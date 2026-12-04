import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Request } from 'express';
import QRCode from 'qrcode';
import {
  BUSINESS_DEFAULTS,
  calculateCancellationSettlement,
  calculateRentalQuote,
  ClosedDayRule,
  FulfillmentType,
  getRentalWindow,
  ShiftType,
  validateRentalOpenMilestones,
} from '@rental/shared';
import { DatabaseService } from '../common/database/database.service';
import { RedisService } from '../common/redis/redis.service';
import { AuthUser, JwtAuthGuard } from '../common/guards/auth.guard';
import { generatePublicOrderCode, randomTokenBase64Url } from '../common/security/crypto.util';
import { DistanceService } from './pricing.module';
import { NotificationService } from './notification.service';

export class CreateOrderLineDto {
  @IsInt()
  modelId: number;

  @IsInt()
  @Min(1)
  qty: number;
}

export class CreateOrderDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateOrderLineDto)
  items: CreateOrderLineDto[];

  @IsString()
  startDate: string;

  @IsIn(['MORNING', 'AFTERNOON'])
  startShift: ShiftType;

  @IsInt()
  @Min(1)
  slotCount: number;

  @IsNumber()
  @Min(0.3)
  @Max(1)
  depositOnlineRatio: number;

  @IsIn(['STORE_PICKUP', 'HOME_DELIVERY'])
  fulfillmentPickup: FulfillmentType;

  @IsIn(['STORE_PICKUP', 'HOME_DELIVERY'])
  fulfillmentReturn: FulfillmentType;

  @IsOptional()
  @IsString()
  deliveryAddress?: string;

  @IsOptional()
  @IsString()
  district?: string;

  @IsOptional()
  @IsString()
  voucherCode?: string;

  @IsOptional()
  @IsString()
  rentalPurpose?: string;

  @IsOptional()
  @IsString()
  refundBankName?: string;

  @IsOptional()
  @IsString()
  refundBankAccount?: string;

  @IsOptional()
  @IsString()
  refundBankHolder?: string;

  @IsOptional()
  @IsString()
  utmSessionToken?: string;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

@Injectable()
export class BookingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly distanceService: DistanceService,
    private readonly notifier: NotificationService,
  ) {}

  async createHold(user: AuthUser, dto: CreateOrderDto) {
    const holdToken = randomTokenBase64Url(16);
    await this.redis.set(
      `hold:${user.sub}:${holdToken}`,
      JSON.stringify({ ...dto, createdAt: Date.now() }),
      BUSINESS_DEFAULTS.HOLD_TTL_MINUTES * 60,
    );
    return {
      holdToken,
      expiresInSeconds: BUSINESS_DEFAULTS.HOLD_TTL_MINUTES * 60,
    };
  }

  async createOrder(user: AuthUser, dto: CreateOrderDto) {
    if (!user.emailVerified) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Vui lòng xác minh email trước khi đặt thuê',
      });
    }

    const custRes = await this.db.query(
      `SELECT u.email, u.full_name, c.blacklist_flag, c.kyc_status
         FROM app_user u JOIN customer c ON c.user_id = u.id
        WHERE u.id = $1`,
      [user.sub],
    );
    if (!custRes.rowCount) throw new ForbiddenException('Chỉ khách hàng mới có thể tạo đơn thuê');
    const cust = custRes.rows[0];
    if (cust.blacklist_flag) {
      throw new ForbiddenException('Tài khoản đang bị hạn chế đặt thuê (blacklist)');
    }

    // Check closed days (BR-15)
    const closedRes = await this.db.query(
      `SELECT to_char(closed_date, 'YYYY-MM-DD') AS date, scope FROM closed_day WHERE branch_id = $1`,
      [user.branchId || 1],
    );
    const milestoneCheck = validateRentalOpenMilestones(
      dto.startDate,
      dto.startShift,
      dto.slotCount,
      closedRes.rows as ClosedDayRule[],
    );
    if (!milestoneCheck.valid) {
      throw new BadRequestException(milestoneCheck.reason);
    }

    let distanceKm = 0;
    let lat: number | null = null;
    let lng: number | null = null;
    const isDelivery = dto.fulfillmentPickup === 'HOME_DELIVERY' || dto.fulfillmentReturn === 'HOME_DELIVERY';
    if (isDelivery) {
      if (!dto.deliveryAddress?.trim()) {
        throw new BadRequestException('Vui lòng nhập địa chỉ giao/thu hồi tận nơi');
      }
      const est = await this.distanceService.estimateDistanceKm(dto.deliveryAddress);
      distanceKm = est.distanceKm;
      lat = est.lat;
      lng = est.lng;
    }

    const idemKey = dto.idempotencyKey || randomTokenBase64Url(16);

    return this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId || 1 },
      async (client) => {
        // Check idempotency
        const existingRes = await client.query(
          `SELECT id, public_order_code, status, total_amount, online_deposit, pay_on_receive_deposit
             FROM rental_order WHERE idempotency_key = $1`,
          [idemKey],
        );
        if (existingRes.rowCount) {
          return existingRes.rows[0];
        }

        const modelIds = dto.items.map((i) => i.modelId);
        const modelsRes = await client.query(
          `SELECT pm.id, pm.name, pm.min_slots, pm.buffer_slots, pm.deposit_amount,
                  pr.price_day, pr.price_half_day, pr.price_week, fs.sale_day_price, fs.id AS flash_sale_id
             FROM product_model pm
             JOIN LATERAL (
               SELECT price_day, price_half_day, price_week FROM price_rule
                WHERE model_id = pm.id AND effective_from <= now() ORDER BY effective_from DESC LIMIT 1
             ) pr ON true
             LEFT JOIN LATERAL (
               SELECT id, sale_day_price FROM flash_sale
                WHERE model_id = pm.id AND now() BETWEEN start_at AND end_at AND sold < quota LIMIT 1
             ) fs ON true
            WHERE pm.id = ANY($1::bigint[])`,
          [modelIds],
        );
        const modelMap = new Map(modelsRes.rows.map((r) => [Number(r.id), r]));

        const quoteItems = dto.items.map((line) => {
          const m = modelMap.get(line.modelId);
          if (!m) throw new BadRequestException(`Thiết bị #${line.modelId} không tồn tại`);
          return {
            modelId: String(m.id),
            name: m.name,
            qty: line.qty,
            minShifts: Number(m.min_slots),
            priceDay: Number(m.price_day),
            priceHalfDay: Number(m.price_half_day),
            priceWeek: Number(m.price_week),
            depositAmount: Number(m.deposit_amount),
            flashSaleDayPrice: m.sale_day_price ? Number(m.sale_day_price) : null,
          };
        });

        let voucherRow: any = null;
        if (dto.voucherCode?.trim()) {
          const vRes = await client.query(
            `SELECT * FROM voucher WHERE upper(code) = upper($1)`,
            [dto.voucherCode.trim()],
          );
          if (!vRes.rowCount) throw new BadRequestException('Voucher không tồn tại');
          voucherRow = vRes.rows[0];
        }

        const surchargesRes = await client.query(
          `SELECT name, to_char(from_date, 'YYYY-MM-DD') AS "fromDate", to_char(to_date, 'YYYY-MM-DD') AS "toDate", percent
             FROM season_surcharge WHERE is_active = true`,
        );

        const quote = calculateRentalQuote({
          items: quoteItems,
          startDate: dto.startDate,
          startShift: dto.startShift,
          slotCount: dto.slotCount,
          depositOnlineRatio: dto.depositOnlineRatio,
          fulfillmentPickup: dto.fulfillmentPickup,
          fulfillmentReturn: dto.fulfillmentReturn,
          distanceKm,
          voucher: voucherRow
            ? {
                code: voucherRow.code,
                discountType: voucherRow.discount_type,
                value: Number(voucherRow.value),
                maxDiscountAmount: voucherRow.max_discount_amount ? Number(voucherRow.max_discount_amount) : undefined,
                minOrderAmount: Number(voucherRow.min_order_amount),
              }
            : null,
          seasonSurcharges: surchargesRes.rows.map((s) => ({
            name: s.name,
            fromDate: s.fromDate,
            toDate: s.toDate,
            percent: Number(s.percent),
          })),
        });

        // Determine whether eKYC / fast face reverify is needed (BR-03)
        const needFullKyc = cust.kyc_status !== 'VERIFIED';
        const initialStatus = needFullKyc || quote.needFaceReverify ? 'PENDING_KYC' : 'PENDING_SIGN';

        const win0 = getRentalWindow(dto.startDate, dto.startShift, dto.slotCount, 0);
        const publicOrderCode = generatePublicOrderCode('TC');

        let utmSessionId: number | null = null;
        if (dto.utmSessionToken) {
          const sRes = await client.query(
            `SELECT id FROM utm_session WHERE session_token = $1`,
            [dto.utmSessionToken],
          );
          utmSessionId = sRes.rows[0]?.id ?? null;
        }

        const ordRes = await client.query(
          `INSERT INTO rental_order(
             public_order_code, customer_id, branch_id, start_date, start_shift, slot_count,
             start_slot, end_slot, pickup_at, return_at, fulfillment_pickup, fulfillment_return,
             delivery_address, district, lat, lng, distance_km, rental_purpose, status,
             total_rent, surcharge_total, voucher_id, voucher_discount, delivery_fee,
             total_amount, deposit_total, online_deposit_ratio, online_deposit, pay_on_receive_deposit,
             utm_session_id, idempotency_key, refund_bank_name, refund_bank_account, refund_bank_holder
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
             $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24,
             $25, $26, $27, $28, $29, $30, $31, $32, $33, $34
           ) RETURNING id, public_order_code, status, total_amount, total_rent, deposit_total, online_deposit, pay_on_receive_deposit, delivery_fee`,
          [
            publicOrderCode,
            user.sub,
            user.branchId || 1,
            dto.startDate,
            dto.startShift,
            dto.slotCount,
            win0.startSlot,
            win0.endSlotExclusive,
            win0.pickupAtIso,
            win0.returnAtIso,
            dto.fulfillmentPickup,
            dto.fulfillmentReturn,
            dto.deliveryAddress || null,
            dto.district || 'Quận 1',
            lat,
            lng,
            distanceKm,
            dto.rentalPurpose || 'Du lịch',
            initialStatus,
            quote.netRent,
            quote.surchargeTotal,
            voucherRow ? voucherRow.id : null,
            quote.voucherDiscount,
            quote.deliveryFee,
            quote.netRent + quote.deliveryFee,
            quote.totalDeposit,
            dto.depositOnlineRatio,
            quote.onlineDeposit,
            quote.payOnReceiveDeposit,
            utmSessionId,
            idemKey,
            dto.refundBankName || null,
            dto.refundBankAccount || null,
            dto.refundBankHolder || null,
          ],
        );
        const order = ordRes.rows[0];

        if (voucherRow) {
          await client.query(`SELECT sp_apply_voucher($1, $2, $3, $4)`, [
            voucherRow.code,
            order.id,
            user.sub,
            quote.voucherDiscount,
          ]);
        }

        // Assign physical units using exclusion constraint retry loop ordered by id ASC (SEC-DB-11 / Mục 4.6.2)
        for (let idx = 0; idx < dto.items.length; idx++) {
          const line = dto.items[idx];
          const m = modelMap.get(line.modelId);
          const qb = quote.items[idx];
          const bufferSlots = Number(m.buffer_slots) + (isDelivery ? 1 : 0);
          const win = getRentalWindow(dto.startDate, dto.startShift, dto.slotCount, bufferSlots);

          if (m.flash_sale_id) {
            const fsUpdate = await client.query(
              `UPDATE flash_sale SET sold = sold + $1 WHERE id = $2 AND sold + $1 <= quota RETURNING id`,
              [line.qty, m.flash_sale_id],
            );
            if (!fsUpdate.rowCount) {
              throw new BadRequestException(`Flash Sale cho ${m.name} đã hết suất`);
            }
          }

          const candidatesRes = await client.query(
            `SELECT id FROM asset_unit
              WHERE model_id = $1 AND branch_id = $2
                AND status NOT IN ('MAINTENANCE', 'RETIRED', 'LOST')
              ORDER BY rent_count ASC, id ASC`,
            [line.modelId, user.branchId || 1],
          );

          let assigned = 0;
          for (const candidate of candidatesRes.rows) {
            if (assigned >= line.qty) break;
            const oiRes = await client.query(
              `INSERT INTO order_item(
                 order_id, model_id, unit_id, price_day_snapshot, price_half_snapshot,
                 price_snapshot, slot_count, deposit_amount, flash_sale_id
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
              [
                order.id,
                line.modelId,
                candidate.id,
                m.price_day,
                m.price_half_day,
                qb.unitRent,
                dto.slotCount,
                m.deposit_amount,
                m.flash_sale_id || null,
              ],
            );
            const oiId = oiRes.rows[0].id;

            // Use SAVEPOINT so exclusion constraint (23P01) rolls back only this candidate attempt
            await client.query('SAVEPOINT try_alloc');
            try {
              await client.query(
                `INSERT INTO allocation(unit_id, order_item_id, period, kind, hold_expires_at)
                 VALUES ($1, $2, int4range($3, $4, '[)'), 'HOLD', now() + interval '15 minutes')`,
                [candidate.id, oiId, win.startSlot, win.bufferEndSlotExclusive],
              );
              await client.query('RELEASE SAVEPOINT try_alloc');
              assigned++;
            } catch (err: any) {
              await client.query('ROLLBACK TO SAVEPOINT try_alloc');
              if (err?.code === '23P01') {
                await client.query(`DELETE FROM order_item WHERE id = $1`, [oiId]);
                continue;
              }
              throw err;
            }
          }

          if (assigned < line.qty) {
            throw new BadRequestException(
              `Không đủ thiết bị "${m.name}" còn trống cho khung ca đã chọn (còn ${assigned}/${line.qty})`,
            );
          }
        }

        if (isDelivery) {
          await client.query(
            `INSERT INTO delivery_order(order_id, direction, address, district, lat, lng, distance_km, fee, scheduled_window, status)
             VALUES ($1, 'DELIVERY', $2, $3, $4, $5, $6, $7, $8, 'PENDING')`,
            [
              order.id,
              dto.deliveryAddress,
              dto.district || 'Quận 1',
              lat,
              lng,
              distanceKm,
              quote.deliveryFee,
              `${dto.startDate} ${dto.startShift}`,
            ],
          );
        }

        return {
          ...order,
          needFullKyc,
          needFaceReverify: quote.needFaceReverify,
          payNowTotal: quote.payNowTotal,
          holdExpiresMinutes: BUSINESS_DEFAULTS.HOLD_TTL_MINUTES,
        };
      },
    );
  }

  async listMyOrders(user: AuthUser) {
    const res = await this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId },
      async (client) => {
        return client.query(
          `SELECT o.id, o.public_order_code, o.status, o.start_date, o.start_shift, o.slot_count,
                  o.pickup_at, o.return_at, o.total_rent, o.delivery_fee, o.total_amount,
                  o.deposit_total, o.online_deposit, o.pay_on_receive_deposit, o.created_at,
                  json_agg(json_build_object('modelName', pm.name, 'serial', au.serial, 'rent', oi.price_snapshot)) AS items
             FROM rental_order o
             JOIN order_item oi ON oi.order_id = o.id
             JOIN product_model pm ON pm.id = oi.model_id
             LEFT JOIN asset_unit au ON au.id = oi.unit_id
            GROUP BY o.id
            ORDER BY o.created_at DESC`,
        );
      },
    );
    return res.rows;
  }

  async getOrderByPublicCode(user: AuthUser, publicCode: string) {
    return this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId },
      async (client) => {
        const res = await client.query(
          `SELECT o.*,
                  c.id AS contract_id, c.status AS contract_status, c.pdf_hash, c.signed_at,
                  pq.status AS pickup_qr_status,
                  json_agg(json_build_object(
                    'orderItemId', oi.id, 'modelId', pm.id, 'modelName', pm.name,
                    'unitId', au.id, 'serial', au.serial, 'barcode', au.barcode,
                    'rent', oi.price_snapshot, 'deposit', oi.deposit_amount
                  )) AS items
             FROM rental_order o
             JOIN order_item oi ON oi.order_id = o.id
             JOIN product_model pm ON pm.id = oi.model_id
             LEFT JOIN asset_unit au ON au.id = oi.unit_id
             LEFT JOIN contract c ON c.order_id = o.id
             LEFT JOIN pickup_qr pq ON pq.order_id = o.id
            WHERE o.public_order_code = $1
            GROUP BY o.id, c.id, pq.id`,
          [publicCode],
        );
        if (!res.rowCount) {
          throw new NotFoundException('Không tìm thấy đơn thuê');
        }
        return res.rows[0];
      },
    );
  }

  async getPickupQr(user: AuthUser, publicCode: string) {
    const order = await this.getOrderByPublicCode(user, publicCode);
    if (order.status !== 'CONFIRMED') {
      throw new BadRequestException('Mã QR nhận đơn chỉ khả dụng khi đơn ở trạng thái CONFIRMED');
    }
    const tokenKey = `pickup_qr_plain:${order.id}`;
    let token = await this.redis.get(tokenKey);
    if (!token) {
      // If cache cleared in dev, display token derived reference or instruct reissue
      token = `QR-${order.public_order_code}`;
    }
    const qrDataUrl = await QRCode.toDataURL(token, { width: 280, margin: 2 });
    return {
      publicOrderCode: order.public_order_code,
      token,
      qrDataUrl,
      payOnReceiveDeposit: Number(order.pay_on_receive_deposit),
    };
  }

  async extendOrder(user: AuthUser, publicCode: string, extraSlots: number) {
    if (!Number.isInteger(extraSlots) || extraSlots < 1) {
      throw new BadRequestException('Số ca gia hạn phải >= 1 (bội số 0,5 ngày)');
    }
    return this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId },
      async (client) => {
        const oRes = await client.query(
          `SELECT * FROM rental_order WHERE public_order_code = $1 FOR UPDATE`,
          [publicCode],
        );
        if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn');
        const order = oRes.rows[0];
        if (order.status !== 'IN_RENTAL') {
          throw new BadRequestException('Chỉ gia hạn được đơn đang thuê (IN_RENTAL)');
        }
        const itemsRes = await client.query(
          `SELECT oi.*, pm.buffer_slots, pr.price_day, pr.price_half_day, pr.price_week
             FROM order_item oi
             JOIN product_model pm ON pm.id = oi.model_id
             JOIN LATERAL (SELECT price_day, price_half_day, price_week FROM price_rule WHERE model_id = pm.id ORDER BY effective_from DESC LIMIT 1) pr ON true
            WHERE oi.order_id = $1`,
          [order.id],
        );

        const newSlotCount = Number(order.slot_count) + extraSlots;
        const winNew = getRentalWindow(order.start_date.toISOString().slice(0, 10), order.start_shift, newSlotCount, 0);

        for (const item of itemsRes.rows) {
          const conflict = await client.query(
            `SELECT 1 FROM allocation
              WHERE unit_id = $1 AND order_item_id <> $2
                AND period && int4range($3, $4 + $5, '[)')`,
            [item.unit_id, item.id, order.end_slot, winNew.endSlotExclusive, Number(item.buffer_slots)],
          );
          if (conflict.rowCount) {
            throw new BadRequestException('Thiết bị đã có khách đặt kế tiếp, không thể gia hạn');
          }
          await client.query(
            `UPDATE allocation SET period = int4range($1, $2 + $3, '[)') WHERE order_item_id = $4`,
            [order.start_slot, winNew.endSlotExclusive, Number(item.buffer_slots), item.id],
          );
        }

        const extraCharge = itemsRes.rows.reduce(
          (sum, it) => sum + Math.round(extraSlots * Number(it.price_half_snapshot)),
          0,
        );
        await client.query(
          `UPDATE rental_order
              SET slot_count = $1, end_slot = $2, return_at = $3, updated_at = now()
            WHERE id = $4`,
          [newSlotCount, winNew.endSlotExclusive, winNew.returnAtIso, order.id],
        );

        return {
          publicOrderCode: order.public_order_code,
          newSlotCount,
          newReturnAt: winNew.returnAtIso,
          extraCharge,
        };
      },
    );
  }

  async cancelOrder(user: AuthUser, publicCode: string, isNoShow = false) {
    return this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId },
      async (client) => {
        const oRes = await client.query(
          `SELECT o.*, u.email, u.full_name
             FROM rental_order o JOIN app_user u ON u.id = o.customer_id
            WHERE o.public_order_code = $1 FOR UPDATE`,
          [publicCode],
        );
        if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn');
        const order = oRes.rows[0];
        if (!['PENDING_KYC', 'PENDING_SIGN', 'PENDING_PAYMENT', 'CONFIRMED'].includes(order.status)) {
          throw new BadRequestException('Không thể hủy đơn ở trạng thái hiện tại');
        }

        const paidRes = await client.query(
          `SELECT COALESCE(SUM(amount), 0)::bigint AS paid
             FROM deposit_ledger WHERE order_id = $1 AND entry_type IN ('ONLINE_RECEIPT', 'ON_SITE_RECEIPT')`,
          [order.id],
        );
        const paidTotal = Number(paidRes.rows[0].paid);
        const paidDeposit = Math.min(Number(order.online_deposit), paidTotal);
        const paidRent = Math.max(0, paidTotal - paidDeposit);

        const settlement =
          order.status === 'CONFIRMED'
            ? calculateCancellationSettlement({
                netRent: paidRent,
                paidDeposit,
                pickupAt: new Date(order.pickup_at),
                cancelledAt: new Date(),
                isNoShow,
              })
            : {
                type: 'CANCELLED' as const,
                retainedRentFee: 0,
                refundRentAmount: 0,
                refundDepositAmount: 0,
                totalRefundAmount: 0,
              };

        await client.query(`UPDATE rental_order SET status = $1, updated_at = now() WHERE id = $2`, [
          settlement.type,
          order.id,
        ]);
        await client.query(
          `DELETE FROM allocation WHERE order_item_id IN (SELECT id FROM order_item WHERE order_id = $1)`,
          [order.id],
        );
        await client.query(
          `UPDATE pickup_qr SET status = 'REVOKED' WHERE order_id = $1 AND status = 'ACTIVE'`,
          [order.id],
        );

        if (settlement.totalRefundAmount > 0) {
          await client.query(
            `INSERT INTO deposit_ledger(order_id, entry_type, amount, reason, actor_id)
             VALUES ($1, 'REFUND', $2, $3, $4)`,
            [
              order.id,
              settlement.totalRefundAmount,
              `Hoàn tiền theo quy tắc hủy (${settlement.type})`,
              user.sub,
            ],
          );
        }

        await this.notifier.sendEmail({
          to: order.email,
          subject: `Xác nhận hủy đơn ${order.public_order_code}`,
          html: `<p>Đơn ${order.public_order_code} đã chuyển sang ${settlement.type}. Số tiền hoàn dự kiến: ${settlement.totalRefundAmount.toLocaleString('vi-VN')}đ.</p>`,
        });

        return settlement;
      },
    );
  }
}

@Controller()
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  @Post('holds')
  @UseGuards(JwtAuthGuard)
  createHold(@Req() req: Request & { user: AuthUser }, @Body() dto: CreateOrderDto) {
    return this.bookingService.createHold(req.user, dto);
  }

  @Post('orders')
  @UseGuards(JwtAuthGuard)
  createOrder(@Req() req: Request & { user: AuthUser }, @Body() dto: CreateOrderDto) {
    return this.bookingService.createOrder(req.user, dto);
  }

  @Get('orders/my')
  @UseGuards(JwtAuthGuard)
  listMyOrders(@Req() req: Request & { user: AuthUser }) {
    return this.bookingService.listMyOrders(req.user);
  }

  @Get('orders/:publicCode')
  @UseGuards(JwtAuthGuard)
  getOrder(@Req() req: Request & { user: AuthUser }, @Param('publicCode') publicCode: string) {
    return this.bookingService.getOrderByPublicCode(req.user, publicCode);
  }

  @Get('orders/:publicCode/pickup-qr')
  @UseGuards(JwtAuthGuard)
  getPickupQr(@Req() req: Request & { user: AuthUser }, @Param('publicCode') publicCode: string) {
    return this.bookingService.getPickupQr(req.user, publicCode);
  }

  @Post('orders/:publicCode/extend')
  @UseGuards(JwtAuthGuard)
  extendOrder(
    @Req() req: Request & { user: AuthUser },
    @Param('publicCode') publicCode: string,
    @Body('extraSlots') extraSlots: number,
  ) {
    return this.bookingService.extendOrder(req.user, publicCode, Number(extraSlots));
  }

  @Post('orders/:publicCode/cancel')
  @UseGuards(JwtAuthGuard)
  cancelOrder(
    @Req() req: Request & { user: AuthUser },
    @Param('publicCode') publicCode: string,
    @Body('isNoShow') isNoShow?: boolean,
  ) {
    return this.bookingService.cancelOrder(req.user, publicCode, Boolean(isNoShow));
  }
}
