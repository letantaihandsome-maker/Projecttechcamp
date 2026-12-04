import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Res,
  Req,
  UseGuards,
} from '@nestjs/common';
import bwipjs from 'bwip-js';
import { Request, Response } from 'express';
import { calculateLateFee } from '@rental/shared';
import { DatabaseService } from '../common/database/database.service';
import { AuthUser, JwtAuthGuard, RequirePermissions, RolesGuard } from '../common/guards/auth.guard';
import { sha256Hex } from '../common/security/crypto.util';
import { NotificationService } from './notification.service';

@Injectable()
export class WarehouseService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifier: NotificationService,
  ) {}

  async scanPickupQr(staff: AuthUser, token: string, place: 'COUNTER' | 'DELIVERY') {
    const hash = sha256Hex(token);
    return this.db.withTransaction(
      { userId: staff.sub, role: staff.role, branchId: staff.branchId },
      async (client) => {
        const qRes = await client.query(
          `SELECT pq.*, o.public_order_code, o.status AS order_status, o.pay_on_receive_deposit,
                  o.pickup_at, o.return_at, u.full_name AS customer_name
             FROM pickup_qr pq
             JOIN rental_order o ON o.id = pq.order_id
             JOIN app_user u ON u.id = o.customer_id
            WHERE pq.token_hash = $1 FOR UPDATE`,
          [hash],
        );

        if (!qRes.rowCount || qRes.rows[0].status !== 'ACTIVE' || qRes.rows[0].order_status !== 'CONFIRMED') {
          await client.query(
            `INSERT INTO audit_log(entity, action, new_value, actor_id)
             VALUES ('PICKUP_QR', 'SCAN_FAILED', $1, $2)`,
            [JSON.stringify({ place, reason: !qRes.rowCount ? 'NOT_FOUND' : qRes.rows[0].status }), staff.sub],
          );
          throw new BadRequestException('Mã QR nhận đơn không hợp lệ, đã sử dụng hoặc đơn đã hủy');
        }

        const row = qRes.rows[0];
        const itemsRes = await client.query(
          `SELECT oi.id AS order_item_id, pm.name AS model_name, au.id AS unit_id, au.serial, au.barcode
             FROM order_item oi
             JOIN product_model pm ON pm.id = oi.model_id
             LEFT JOIN asset_unit au ON au.id = oi.unit_id
            WHERE oi.order_id = $1`,
          [row.order_id],
        );

        await client.query(
          `INSERT INTO audit_log(entity, entity_id, action, new_value, actor_id)
           VALUES ('PICKUP_QR', $1, 'SCAN_OK', $2, $3)`,
          [row.order_id, JSON.stringify({ place }), staff.sub],
        );

        return {
          publicOrderCode: row.public_order_code,
          customerName: row.customer_name,
          payOnReceiveDeposit: Number(row.pay_on_receive_deposit),
          pickupAt: row.pickup_at,
          returnAt: row.return_at,
          items: itemsRes.rows,
        };
      },
    );
  }

  async handover(
    staff: AuthUser,
    body: {
      publicOrderCode: string;
      qrToken: string;
      place: 'COUNTER' | 'DELIVERY';
      collectedRemainingDeposit: number;
      collectionChannel: 'CASH' | 'COUNTER_QR';
      checklist?: Record<string, boolean>;
      photos?: string[];
      notes?: string;
    },
  ) {
    return this.db.withTransaction(
      { userId: staff.sub, role: staff.role, branchId: staff.branchId },
      async (client) => {
        const oRes = await client.query(
          `SELECT o.*, u.email FROM rental_order o JOIN app_user u ON u.id = o.customer_id
            WHERE o.public_order_code = $1 FOR UPDATE`,
          [body.publicOrderCode],
        );
        if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn');
        const order = oRes.rows[0];

        const qrHash = sha256Hex(body.qrToken);
        const qrRes = await client.query(
          `SELECT * FROM pickup_qr WHERE order_id = $1 AND token_hash = $2 AND status = 'ACTIVE' FOR UPDATE`,
          [order.id, qrHash],
        );
        if (!qrRes.rowCount) {
          throw new BadRequestException('Mã QR nhận đơn không hợp lệ hoặc đã sử dụng');
        }

        const due = Number(order.pay_on_receive_deposit);
        if (Number(body.collectedRemainingDeposit) < due) {
          throw new BadRequestException(`Chưa thu đủ phần cọc còn lại (${due.toLocaleString('vi-VN')}đ) (BR-04)`);
        }

        if (due > 0) {
          await client.query(
            `INSERT INTO deposit_ledger(order_id, entry_type, amount, reason, actor_id)
             VALUES ($1, 'ON_SITE_RECEIPT', $2, $3, $4)`,
            [order.id, due, `Thu cọc còn lại tại ${body.place} (${body.collectionChannel})`, staff.sub],
          );
        }

        const itemsRes = await client.query(`SELECT id, unit_id FROM order_item WHERE order_id = $1`, [order.id]);
        for (const item of itemsRes.rows) {
          await client.query(
            `INSERT INTO handover_record(order_item_id, kind, place, checklist_json, notes, photos_json, employee_id)
             VALUES ($1, 'HANDOVER', $2, $3, $4, $5, $6)`,
            [
              item.id,
              body.place,
              JSON.stringify(body.checklist || { accessoriesOk: true, bodyClean: true }),
              body.notes || '',
              JSON.stringify(body.photos || []),
              staff.sub,
            ],
          );
          if (item.unit_id) {
            await client.query(
              `UPDATE asset_unit SET status = 'RENTED', rent_count = rent_count + 1, updated_at = now() WHERE id = $1`,
              [item.unit_id],
            );
          }
        }

        await client.query(
          `UPDATE pickup_qr SET status = 'USED', scanned_at = now(), scanned_by = $1, scan_place = $2 WHERE id = $3`,
          [staff.sub, body.place, qrRes.rows[0].id],
        );
        await client.query(`UPDATE rental_order SET status = 'IN_RENTAL', updated_at = now() WHERE id = $1`, [order.id]);

        await this.notifier.sendEmail({
          to: order.email,
          subject: `[TechCamp] Biên bản bàn giao đơn ${order.public_order_code}`,
          html: `<p>Thiết bị đơn ${order.public_order_code} đã được bàn giao thành công. Hạn trả: ${new Date(order.return_at).toLocaleString('vi-VN')}.</p>`,
        });

        return { publicOrderCode: order.public_order_code, status: 'IN_RENTAL', qrStatus: 'USED' };
      },
    );
  }

  async receiveReturn(
    staff: AuthUser,
    body: {
      publicOrderCode: string;
      place: 'COUNTER' | 'DELIVERY';
      hasDamage: boolean;
      damageDescription?: string;
      damageSeverity?: number;
      proposedCompensation?: number;
      photos?: string[];
    },
  ) {
    return this.db.withTransaction(
      { userId: staff.sub, role: staff.role, branchId: staff.branchId },
      async (client) => {
        const oRes = await client.query(
          `SELECT * FROM rental_order WHERE public_order_code = $1 FOR UPDATE`,
          [body.publicOrderCode],
        );
        if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn');
        const order = oRes.rows[0];
        if (!['IN_RENTAL', 'OVERDUE'].includes(order.status)) {
          throw new BadRequestException('Đơn không ở trạng thái đang thuê');
        }

        const itemsRes = await client.query(
          `SELECT id, unit_id, price_half_snapshot FROM order_item WHERE order_id = $1`,
          [order.id],
        );
        const totalHalf = itemsRes.rows.reduce((s, r) => s + Number(r.price_half_snapshot), 0);
        const late = calculateLateFee({
          dueAt: new Date(order.return_at),
          returnedAt: new Date(),
          totalHalfDayPrice: totalHalf,
        });

        if (late.lateFee > 0) {
          await client.query(
            `INSERT INTO deposit_ledger(order_id, entry_type, amount, reason, actor_id)
             VALUES ($1, 'DEDUCT_LATE', $2, $3, $4)`,
            [order.id, late.lateFee, `Phí trả trễ ${late.lateShifts} ca (${late.lateMinutes} phút)`, staff.sub],
          );
        }

        await client.query(
          `UPDATE rental_order SET status = 'RETURNED', actual_return_at = now(), late_fee = $1, updated_at = now() WHERE id = $2`,
          [late.lateFee, order.id],
        );

        for (const item of itemsRes.rows) {
          await client.query(
            `INSERT INTO handover_record(order_item_id, kind, place, photos_json, employee_id, notes)
             VALUES ($1, 'RETURN', $2, $3, $4, $5)`,
            [item.id, body.place, JSON.stringify(body.photos || []), staff.sub, body.damageDescription || 'Kiểm tra bình thường'],
          );
          if (item.unit_id) {
            await client.query(
              `UPDATE asset_unit SET status = $1, updated_at = now() WHERE id = $2`,
              [body.hasDamage ? 'MAINTENANCE' : 'AVAILABLE', item.unit_id],
            );
          }
        }

        if (body.hasDamage && itemsRes.rows[0]) {
          await client.query(
            `INSERT INTO damage_report(order_item_id, description, severity, proposed_amount, photos_json)
             VALUES ($1, $2, $3, $4, $5)`,
            [
              itemsRes.rows[0].id,
              body.damageDescription || 'Hư hỏng phát hiện khi nhận trả',
              body.damageSeverity || 2,
              body.proposedCompensation || 300000,
              JSON.stringify(body.photos || []),
            ],
          );
          await client.query(`UPDATE rental_order SET status = 'DAMAGE_REVIEW', updated_at = now() WHERE id = $1`, [
            order.id,
          ]);
        }

        return {
          publicOrderCode: order.public_order_code,
          status: body.hasDamage ? 'DAMAGE_REVIEW' : 'RETURNED',
          lateFee: late.lateFee,
        };
      },
    );
  }

  async approveDamage(
    owner: AuthUser,
    damageReportId: number,
    body: { decision: 'APPROVED' | 'WAIVED'; approvedAmount: number; reason: string },
  ) {
    return this.db.withTransaction(
      { userId: owner.sub, role: owner.role, branchId: owner.branchId },
      async (client) => {
        const drRes = await client.query(
          `SELECT dr.*, oi.order_id
             FROM damage_report dr JOIN order_item oi ON oi.id = dr.order_item_id
            WHERE dr.id = $1 FOR UPDATE`,
          [damageReportId],
        );
        if (!drRes.rowCount) throw new NotFoundException('Không tìm thấy biên bản hư hỏng');
        const dr = drRes.rows[0];

        const finalAmount = body.decision === 'WAIVED' ? 0 : Math.max(0, Number(body.approvedAmount));
        await client.query(
          `UPDATE damage_report
              SET approval_status = $1, approved_amount = $2, approved_by = $3, reason = $4, updated_at = now()
            WHERE id = $5`,
          [body.decision, finalAmount, owner.sub, body.reason || '', damageReportId],
        );
        if (finalAmount > 0) {
          await client.query(
            `INSERT INTO deposit_ledger(order_id, entry_type, amount, reason, actor_id)
             VALUES ($1, 'DEDUCT_DAMAGE', $2, $3, $4)`,
            [dr.order_id, finalAmount, body.reason || 'Bồi thường hư hỏng được Chủ duyệt', owner.sub],
          );
          await client.query(
            `UPDATE rental_order SET compensation_amount = $1, updated_at = now() WHERE id = $2`,
            [finalAmount, dr.order_id],
          );
        }
        return { id: damageReportId, approvalStatus: body.decision, approvedAmount: finalAmount };
      },
    );
  }

  async listDeliveryTasks(shipper: AuthUser) {
    const res = await this.db.query(
      `SELECT d.*, o.public_order_code, o.pay_on_receive_deposit, u.full_name AS customer_name, u.phone AS customer_phone
         FROM delivery_order d
         JOIN rental_order o ON o.id = d.order_id
         JOIN app_user u ON u.id = o.customer_id
        WHERE (d.shipper_id = $1 OR d.shipper_id IS NULL)
        ORDER BY d.created_at DESC LIMIT 50`,
      [shipper.sub],
    );
    return res.rows;
  }

  async renderBarcodePng(code: string): Promise<Buffer> {
    return bwipjs.toBuffer({
      bcid: 'code128',
      text: code,
      scale: 3,
      height: 12,
      includetext: true,
      textxalign: 'center',
    });
  }
}

@Controller()
export class WarehouseController {
  constructor(private readonly warehouseService: WarehouseService) {}

  @Post('warehouse/scan-qr')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('HANDOVER_AND_RETURN')
  scanQr(
    @Req() req: Request & { user: AuthUser },
    @Body('token') token: string,
    @Body('place') place: 'COUNTER' | 'DELIVERY' = 'COUNTER',
  ) {
    return this.warehouseService.scanPickupQr(req.user, token, place);
  }

  @Post('warehouse/handover')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('HANDOVER_AND_RETURN')
  handover(@Req() req: Request & { user: AuthUser }, @Body() body: any) {
    return this.warehouseService.handover(req.user, body);
  }

  @Post('warehouse/return')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('HANDOVER_AND_RETURN')
  receiveReturn(@Req() req: Request & { user: AuthUser }, @Body() body: any) {
    return this.warehouseService.receiveReturn(req.user, body);
  }

  @Post('damage-reports/:id/approve')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('APPROVE_COMPENSATION')
  approveDamage(
    @Req() req: Request & { user: AuthUser },
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.warehouseService.approveDamage(req.user, Number(id), body);
  }

  @Get('delivery/tasks')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('HANDOVER_AND_RETURN')
  deliveryTasks(@Req() req: Request & { user: AuthUser }) {
    return this.warehouseService.listDeliveryTasks(req.user);
  }

  @Get('warehouse/barcode/:code')
  async barcode(@Param('code') code: string, @Res() res: Response) {
    const png = await this.warehouseService.renderBarcodePng(code);
    res.setHeader('Content-Type', 'image/png');
    res.send(png);
  }
}
