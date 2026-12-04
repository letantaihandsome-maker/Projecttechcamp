import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { BUSINESS_DEFAULTS } from '@rental/shared';
import { DatabaseService } from '../common/database/database.service';
import { RedisService } from '../common/redis/redis.service';
import { AuthUser, JwtAuthGuard, RequirePermissions, RolesGuard } from '../common/guards/auth.guard';
import { randomTokenBase64Url, sanitizeUserHtml, sha256Hex } from '../common/security/crypto.util';

const BOT_UA_REGEX = /(bot|crawler|spider|headless|curl|wget|python-requests|scrapy)/i;

@Injectable()
export class MarketingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  async ingestEvents(
    events: Array<{
      visitorId: string;
      sessionId: string;
      eventName: string;
      ts?: string;
      pageUrl: string;
      modelId?: string;
      props?: Record<string, unknown>;
      utm?: Record<string, string | undefined>;
    }>,
    userAgent: string,
    ip: string,
  ) {
    if (!Array.isArray(events) || events.length === 0) return { accepted: 0 };
    const isBotUa = BOT_UA_REGEX.test(userAgent || '');
    const ipHash = sha256Hex(ip || 'unknown');
    const uaHash = sha256Hex(userAgent || 'unknown');

    // Velocity bot filter (Mục 5.3.4)
    const rate = await this.redis.incrWithWindow(`rl:track:${ipHash}`, 10);
    const isBot = isBotUa || rate > 80;

    let accepted = 0;
    for (const ev of events.slice(0, 20)) {
      if (!ev.sessionId || !ev.eventName || !ev.pageUrl) continue;
      const utmSource = ev.utm?.utm_source || 'direct';
      const utmMedium = ev.utm?.utm_medium || 'none';
      const utmCampaign = ev.utm?.utm_campaign || null;
      const utmContent = ev.utm?.utm_content || null;

      const sessRes = await this.db.query(
        `INSERT INTO utm_session(visitor_id, session_token, utm_source, utm_medium, utm_campaign, utm_content, landing_url, referrer, user_agent_hash, ip_hash, is_bot)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (session_token) DO UPDATE SET last_seen = now()
         RETURNING id`,
        [
          ev.visitorId || 'anonymous',
          ev.sessionId,
          utmSource,
          utmMedium,
          utmCampaign,
          utmContent,
          ev.utm?.landing_url || ev.pageUrl,
          ev.utm?.referrer || null,
          uaHash,
          ipHash,
          isBot,
        ],
      );
      const dbSessId = sessRes.rows[0].id;
      await this.db.query(
        `INSERT INTO event_log(session_id, event_name, ts, model_id, page_url, props)
         VALUES ($1, $2, COALESCE($3::timestamptz, now()), $4, $5, $6)`,
        [
          dbSessId,
          ev.eventName,
          ev.ts || null,
          ev.modelId && /^\d+$/.test(String(ev.modelId)) ? Number(ev.modelId) : null,
          ev.pageUrl.slice(0, 500),
          JSON.stringify(ev.props || {}),
        ],
      );
      accepted++;
    }
    return { accepted, isBot };
  }

  async trackReferralClick(code: string, ip: string, userAgent: string) {
    const lRes = await this.db.query(`SELECT id FROM referral_link WHERE code = $1 AND is_active = true`, [code]);
    if (!lRes.rowCount) return { recorded: false };
    const linkId = lRes.rows[0].id;
    const ipHash = sha256Hex(ip || 'unknown');
    const uaHash = sha256Hex(userAgent || 'unknown');

    const recentDup = await this.db.query(
      `SELECT 1 FROM referral_click
        WHERE link_id = $1 AND ip_hash = $2 AND user_agent_hash = $3
          AND clicked_at > now() - interval '1 hour' LIMIT 1`,
      [linkId, ipHash, uaHash],
    );
    const isBot = BOT_UA_REGEX.test(userAgent || '');
    const isValid = !isBot && !recentDup.rowCount;

    await this.db.query(
      `INSERT INTO referral_click(link_id, ip_hash, user_agent_hash, is_valid) VALUES ($1, $2, $3, $4)`,
      [linkId, ipHash, uaHash, isValid],
    );
    if (isValid) {
      await this.db.query(`UPDATE referral_link SET click_count = click_count + 1 WHERE id = $1`, [linkId]);
    }
    return { recorded: true, isValid };
  }

  async submitReview(
    user: AuthUser,
    body: { publicOrderCode: string; modelId: number; rating: number; content: string; locationTag?: string; photos?: string[] },
  ) {
    const oRes = await this.db.query(
      `SELECT id FROM rental_order WHERE public_order_code = $1 AND customer_id = $2 AND status = 'COMPLETED'`,
      [body.publicOrderCode, user.sub],
    );
    if (!oRes.rowCount) {
      throw new ForbiddenException('Chỉ khách có đơn Hoàn tất mới được gửi đánh giá (BR-08)');
    }
    const cleanContent = sanitizeUserHtml(body.content || '');
    if (!cleanContent) throw new BadRequestException('Nội dung đánh giá không hợp lệ');

    const rRes = await this.db.query(
      `INSERT INTO review(order_id, model_id, customer_id, rating, content, location_tag, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'PENDING') RETURNING id`,
      [
        oRes.rows[0].id,
        body.modelId,
        user.sub,
        Math.min(5, Math.max(1, Number(body.rating))),
        cleanContent,
        sanitizeUserHtml(body.locationTag || ''),
      ],
    );
    const reviewId = rRes.rows[0].id;
    for (const url of (body.photos || []).slice(0, 5)) {
      await this.db.query(`INSERT INTO review_photo(review_id, photo_url) VALUES ($1, $2)`, [reviewId, url]);
    }
    return { id: reviewId, status: 'PENDING', sanitizedContent: cleanContent };
  }

  async moderateReview(reviewId: number, decision: 'APPROVED' | 'REJECTED', storeReply?: string) {
    const res = await this.db.query(
      `UPDATE review SET status = $1, store_reply = $2 WHERE id = $3 RETURNING id, customer_id, status`,
      [decision, storeReply ? sanitizeUserHtml(storeReply) : null, reviewId],
    );
    if (!res.rowCount) throw new BadRequestException('Không tìm thấy đánh giá');
    const rev = res.rows[0];

    if (decision === 'APPROVED') {
      const photos = await this.db.query(`SELECT count(*)::int AS cnt FROM review_photo WHERE review_id = $1`, [reviewId]);
      if (photos.rows[0].cnt > 0) {
        const bonus = BUSINESS_DEFAULTS.REVIEW_PHOTO_BONUS_POINTS;
        await this.db.query(
          `UPDATE loyalty_account SET points = points + $1, updated_at = now() WHERE customer_id = $2`,
          [bonus, rev.customer_id],
        );
        await this.db.query(
          `INSERT INTO loyalty_transaction(customer_id, tx_type, points, source_ref) VALUES ($1, 'EARN', $2, $3)`,
          [rev.customer_id, bonus, `REVIEW_PHOTO:${reviewId}`],
        );
      }
    }
    return rev;
  }

  async getMyLoyalty(user: AuthUser) {
    const acc = await this.db.query(`SELECT points FROM loyalty_account WHERE customer_id = $1`, [user.sub]);
    const txs = await this.db.query(
      `SELECT * FROM loyalty_transaction WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [user.sub],
    );
    const ref = await this.db.query(`SELECT * FROM referral_link WHERE owner_customer_id = $1`, [user.sub]);
    return {
      points: acc.rows[0]?.points ?? 0,
      transactions: txs.rows,
      referral: ref.rows[0] ?? null,
    };
  }

  async redeemPoints(user: AuthUser, pointsToRedeem: number) {
    if (!Number.isInteger(pointsToRedeem) || pointsToRedeem < 100) {
      throw new BadRequestException('Cần tối thiểu 100 điểm để đổi voucher');
    }
    return this.db.withTransaction({ userId: user.sub, role: user.role }, async (client) => {
      const acc = await client.query(
        `UPDATE loyalty_account SET points = points - $1, updated_at = now()
          WHERE customer_id = $2 AND points >= $1 RETURNING points`,
        [pointsToRedeem, user.sub],
      );
      if (!acc.rowCount) throw new BadRequestException('Số dư điểm không đủ');
      const discountVnd = pointsToRedeem * 500; // 100 pts = 50,000đ voucher
      const code = `PTS-${randomTokenBase64Url(4).toUpperCase()}`;
      await client.query(
        `INSERT INTO voucher(code, discount_type, value, min_order_amount, valid_to, max_uses, per_customer_limit)
         VALUES ($1, 'FIXED_AMOUNT', $2, $3, now() + interval '90 days', 1, 1)`,
        [code, discountVnd, discountVnd * 2],
      );
      await client.query(
        `INSERT INTO loyalty_transaction(customer_id, tx_type, points, source_ref) VALUES ($1, 'REDEEM', $2, $3)`,
        [user.sub, -pointsToRedeem, `VOUCHER:${code}`],
      );
      return { voucherCode: code, discountValue: discountVnd, remainingPoints: acc.rows[0].points };
    });
  }
}

@Controller()
export class MarketingController {
  constructor(private readonly marketingService: MarketingService) {}

  @Post('track')
  @HttpCode(200)
  track(@Body('events') events: any[], @Req() req: Request) {
    return this.marketingService.ingestEvents(events, req.headers['user-agent'] || '', req.ip || '');
  }

  @Post('referral/click')
  @HttpCode(200)
  referralClick(@Body('code') code: string, @Req() req: Request) {
    return this.marketingService.trackReferralClick(code || '', req.ip || '', req.headers['user-agent'] || '');
  }

  @Post('reviews')
  @UseGuards(JwtAuthGuard)
  submitReview(@Req() req: Request & { user: AuthUser }, @Body() body: any) {
    return this.marketingService.submitReview(req.user, body);
  }

  @Post('reviews/:id/moderate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('MODERATE_REVIEW')
  moderateReview(
    @Param('id') id: string,
    @Body('decision') decision: 'APPROVED' | 'REJECTED',
    @Body('storeReply') storeReply?: string,
  ) {
    return this.marketingService.moderateReview(Number(id), decision, storeReply);
  }

  @Get('loyalty/me')
  @UseGuards(JwtAuthGuard)
  myLoyalty(@Req() req: Request & { user: AuthUser }) {
    return this.marketingService.getMyLoyalty(req.user);
  }

  @Post('loyalty/redeem')
  @UseGuards(JwtAuthGuard)
  redeem(@Req() req: Request & { user: AuthUser }, @Body('points') points: number) {
    return this.marketingService.redeemPoints(req.user, Number(points));
  }
}
