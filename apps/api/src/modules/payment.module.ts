import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import QRCode from 'qrcode';
import { Request } from 'express';
import { DatabaseService } from '../common/database/database.service';
import { RedisService } from '../common/redis/redis.service';
import { AuthUser, JwtAuthGuard, RequirePermissions, RolesGuard } from '../common/guards/auth.guard';
import {
  computePayosSignature,
  randomTokenBase64Url,
  sha256Hex,
  timingSafeEqualHex,
} from '../common/security/crypto.util';
import { NotificationService } from './notification.service';

@Injectable()
export class PaymentService {
  private readonly checksumKey = process.env.PAYOS_CHECKSUM_KEY || 'your-payos-checksum-key-dev';

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifier: NotificationService,
  ) {}

  async createCheckout(user: AuthUser, publicOrderCode: string, depositOnlineRatio?: number) {
    return this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId },
      async (client) => {
        const oRes = await client.query(
          `SELECT * FROM rental_order WHERE public_order_code = $1 FOR UPDATE`,
          [publicOrderCode],
        );
        if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn thuê');
        const order = oRes.rows[0];
        if (order.status !== 'PENDING_PAYMENT') {
          throw new BadRequestException(`Đơn đang ở trạng thái ${order.status}, chưa thể thanh toán`);
        }

        let onlineDeposit = Number(order.online_deposit);
        let payOnReceive = Number(order.pay_on_receive_deposit);
        if (depositOnlineRatio != null) {
          if (depositOnlineRatio < 0.3 || depositOnlineRatio > 1.0) {
            throw new BadRequestException('Tỷ lệ cọc online phải từ 30% đến 100%');
          }
          onlineDeposit = Math.ceil(Number(order.deposit_total) * depositOnlineRatio);
          payOnReceive = Number(order.deposit_total) - onlineDeposit;
          await client.query(
            `UPDATE rental_order
                SET online_deposit_ratio = $1, online_deposit = $2, pay_on_receive_deposit = $3, updated_at = now()
              WHERE id = $4`,
            [depositOnlineRatio, onlineDeposit, payOnReceive, order.id],
          );
        }

        const amount = Number(order.total_rent) + Number(order.delivery_fee) + onlineDeposit;
        const orderCode = Date.now() * 100 + (Number(order.id) % 100);
        const vietQrContent = `PAYOS|TECHCAMP|${orderCode}|${amount}|${order.public_order_code}`;
        const qrDataUrl = await QRCode.toDataURL(vietQrContent, { width: 260 });

        await client.query(
          `INSERT INTO payment(order_id, order_code, kind, amount, channel, qr_url, checkout_url, expires_at, status, idempotency_key)
           VALUES ($1, $2, 'ONLINE_CHECKOUT', $3, 'PAYOS', $4, $5, now() + interval '15 minutes', 'PENDING', $6)`,
          [
            order.id,
            orderCode,
            amount,
            qrDataUrl,
            `${process.env.APP_BASE_URL || 'http://localhost:3000'}/checkout/result?order=${order.public_order_code}`,
            `chk-${order.id}-${orderCode}`,
          ],
        );

        return {
          publicOrderCode: order.public_order_code,
          orderCode,
          amount,
          onlineDeposit,
          payOnReceiveDeposit: payOnReceive,
          qrDataUrl,
          expiresInSeconds: 900,
          sandboxMode: process.env.PAYOS_MODE || 'sandbox',
        };
      },
    );
  }

  async handlePayosWebhook(body: {
    data: { orderCode: number; amount: number; reference?: string; [k: string]: any };
    signature: string;
  }) {
    if (!body?.data || !body?.signature) {
      throw new UnauthorizedException('Thiếu dữ liệu hoặc chữ ký webhook');
    }

    const expectedSig = computePayosSignature(body.data, this.checksumKey);
    const sigValid = timingSafeEqualHex(expectedSig, body.signature);

    await this.db.query(
      `INSERT INTO payment_event(order_code, source, payload_json, signature_valid, process_result)
       VALUES ($1, 'WEBHOOK', $2, $3, $4)`,
      [body.data.orderCode || null, JSON.stringify(body.data), sigValid, sigValid ? 'PROCESSING' : 'INVALID_SIGNATURE'],
    );

    if (!sigValid) {
      await this.db.query(
        `INSERT INTO alert(alert_type, target_entity, target_id, severity, message)
         VALUES ('INVALID_SIGNATURE', 'PAYMENT', $1, 'CRITICAL', 'Phát hiện webhook PayOS giả mạo chữ ký HMAC')`,
        [String(body.data.orderCode || 'unknown')],
      );
      throw new UnauthorizedException('Chữ ký webhook không hợp lệ');
    }

    const ref = body.data.reference || `PAYOS-${body.data.orderCode}`;
    try {
      const orderInfo = await this.db.withTransaction({ role: 'SYSTEM' }, async (client) => {
        await client.query(`SELECT sp_confirm_payment($1, $2, $3)`, [
          Number(body.data.orderCode),
          Number(body.data.amount),
          ref,
        ]);

        const oRes = await client.query(
          `SELECT o.id, o.public_order_code, o.pay_on_receive_deposit, o.total_rent, o.utm_session_id,
                  u.email, u.full_name, p.id AS payment_id
             FROM payment p
             JOIN rental_order o ON o.id = p.order_id
             JOIN app_user u ON u.id = o.customer_id
            WHERE p.order_code = $1`,
          [Number(body.data.orderCode)],
        );
        const order = oRes.rows[0];

        // Issue 256-bit pickup QR token storing only SHA-256 hash in DB (Mục 4.4.2)
        const existingQr = await client.query(`SELECT id FROM pickup_qr WHERE order_id = $1`, [order.id]);
        let plainQrToken = await this.redis.get(`pickup_qr_plain:${order.id}`);
        if (!existingQr.rowCount) {
          plainQrToken = randomTokenBase64Url(32);
          await client.query(
            `INSERT INTO pickup_qr(order_id, token_hash, status) VALUES ($1, $2, 'ACTIVE')`,
            [order.id, sha256Hex(plainQrToken)],
          );
          await this.redis.set(`pickup_qr_plain:${order.id}`, plainQrToken, 30 * 86400);
        }

        // Server-side purchase tracking event (Mục 5.3.2)
        if (order.utm_session_id) {
          await client.query(
            `INSERT INTO event_log(session_id, event_name, order_id, page_url, props)
             VALUES ($1, 'purchase', $2, '/checkout/result', $3)`,
            [order.utm_session_id, order.id, JSON.stringify({ amount: body.data.amount, channel: 'PAYOS' })],
          );
        }

        return { order, plainQrToken };
      });

      const qrDataUrl = orderInfo.plainQrToken
        ? await QRCode.toDataURL(orderInfo.plainQrToken, { width: 220 })
        : null;

      await this.notifier.sendEmail({
        to: orderInfo.order.email,
        subject: `[TechCamp] Xác nhận đơn thuê ${orderInfo.order.public_order_code} & Mã QR nhận đơn`,
        html: `<p>Xin chào ${orderInfo.order.full_name},</p>
               <p>Đơn <strong>${orderInfo.order.public_order_code}</strong> đã thanh toán thành công.</p>
               <p>Phần cọc còn lại thu khi nhận thiết bị: <strong>${Number(orderInfo.order.pay_on_receive_deposit).toLocaleString('vi-VN')}đ</strong>.</p>
               ${qrDataUrl ? `<p>Mã QR nhận đơn (vui lòng đưa mã này cho CSKH/Shipper khi nhận):</p><img src="${qrDataUrl}" alt="Pickup QR" />` : ''}`,
      });

      return { ok: true, publicOrderCode: orderInfo.order.public_order_code };
    } catch (err: any) {
      const msg = err?.message || 'Payment verification failed';
      await this.db.query(
        `INSERT INTO alert(alert_type, target_entity, target_id, severity, message)
         VALUES ('PAYMENT_MISMATCH', 'PAYMENT', $1, 'HIGH', $2)`,
        [String(body.data.orderCode), msg],
      );
      throw new BadRequestException(msg);
    }
  }

  /**
   * Sandbox helper: generates a genuine signed PayOS webhook payload in non-production
   * so localhost/offline demos can complete the exact webhook signature & idempotency path.
   */
  async simulateSandboxPaid(orderCode: number) {
    if (process.env.NODE_ENV === 'production' && process.env.PAYOS_MODE !== 'sandbox') {
      throw new BadRequestException('Chỉ khả dụng ở chế độ PayOS Sandbox');
    }
    const pRes = await this.db.query(`SELECT order_code, amount FROM payment WHERE order_code = $1`, [orderCode]);
    if (!pRes.rowCount) throw new NotFoundException('Không tìm thấy giao dịch payment');
    const data = {
      orderCode: Number(pRes.rows[0].order_code),
      amount: Number(pRes.rows[0].amount),
      reference: `SBX-${orderCode}`,
    };
    const signature = computePayosSignature(data, this.checksumKey);
    return this.handlePayosWebhook({ data, signature });
  }

  async refundDeposit(actor: AuthUser, publicOrderCode: string, refundAmount: number, reason: string) {
    return this.db.withTransaction(
      { userId: actor.sub, role: actor.role, branchId: actor.branchId },
      async (client) => {
        const oRes = await client.query(
          `SELECT o.*, u.email FROM rental_order o JOIN app_user u ON u.id = o.customer_id
            WHERE o.public_order_code = $1 FOR UPDATE`,
          [publicOrderCode],
        );
        if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn');
        const order = oRes.rows[0];
        const refDoc = `PAYOUT-${order.public_order_code}-${Date.now()}`;
        await client.query(`SELECT sp_refund_deposit($1, $2, $3, $4, $5)`, [
          order.id,
          refundAmount,
          actor.sub,
          reason || 'Hoàn cọc sau quyết toán',
          refDoc,
        ]);

        // Award loyalty points (1 point per 1,000 VND rent, Mục 1.6)
        const points = Math.floor(Number(order.total_rent) / 1000);
        if (points > 0) {
          await client.query(
            `UPDATE loyalty_account SET points = points + $1, updated_at = now() WHERE customer_id = $2`,
            [points, order.customer_id],
          );
          await client.query(
            `INSERT INTO loyalty_transaction(customer_id, tx_type, points, source_ref)
             VALUES ($1, 'EARN', $2, $3)`,
            [order.customer_id, points, `ORDER:${order.public_order_code}`],
          );
        }

        await this.notifier.sendEmail({
          to: order.email,
          subject: `[TechCamp] Hoàn cọc & Mời đánh giá đơn ${order.public_order_code}`,
          html: `<p>Đã hoàn <strong>${refundAmount.toLocaleString('vi-VN')}đ</strong> vào tài khoản ngân hàng của bạn. Bạn được cộng ${points} điểm thưởng!</p>`,
        });
        return { refunded: refundAmount, reference: refDoc, pointsEarned: points };
      },
    );
  }
}

@Controller()
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Post('payments/checkout')
  @UseGuards(JwtAuthGuard)
  checkout(
    @Req() req: Request & { user: AuthUser },
    @Body('publicOrderCode') publicOrderCode: string,
    @Body('depositOnlineRatio') depositOnlineRatio?: number,
  ) {
    return this.paymentService.createCheckout(req.user, publicOrderCode, depositOnlineRatio);
  }

  @Post('webhooks/payment')
  @HttpCode(200)
  webhook(@Body() body: any) {
    return this.paymentService.handlePayosWebhook(body);
  }

  @Post('payments/sandbox-simulate-paid')
  @UseGuards(JwtAuthGuard)
  simulatePaid(@Body('orderCode') orderCode: number) {
    return this.paymentService.simulateSandboxPaid(Number(orderCode));
  }

  @Post('payments/:publicOrderCode/refund')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('APPROVE_REFUND')
  refund(
    @Req() req: Request & { user: AuthUser },
    @Param('publicOrderCode') publicOrderCode: string,
    @Body('refundAmount') refundAmount: number,
    @Body('reason') reason: string,
  ) {
    return this.paymentService.refundDeposit(req.user, publicOrderCode, Number(refundAmount), reason);
  }
}
