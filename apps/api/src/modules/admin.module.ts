import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { UserRole } from '@rental/shared';
import { DatabaseService } from '../common/database/database.service';
import { RedisService } from '../common/redis/redis.service';
import { AuthUser, JwtAuthGuard, RequirePermissions, Roles, RolesGuard } from '../common/guards/auth.guard';
import { hashPasswordArgon2id, randomTokenBase64Url } from '../common/security/crypto.util';

export interface DashboardFilter {
  from?: string;
  to?: string;
  category?: string;
  utmSource?: string;
  district?: string;
}

@Injectable()
export class AdminService implements OnModuleInit, OnModuleDestroy {
  private holdInterval: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit(): void {
    // Background job every 60s: release expired 15-min holds & mark overdue rentals
    this.holdInterval = setInterval(() => {
      this.runBackgroundMaintenance().catch(() => undefined);
    }, 60_000);
  }

  onModuleDestroy(): void {
    if (this.holdInterval) clearInterval(this.holdInterval);
  }

  async runBackgroundMaintenance(): Promise<void> {
    await this.db.query(`SELECT sp_release_expired_holds()`).catch(() => undefined);
    await this.db
      .query(
        `UPDATE rental_order
            SET status = 'OVERDUE', updated_at = now()
          WHERE status = 'IN_RENTAL' AND return_at + interval '60 minutes' < now()`,
      )
      .catch(() => undefined);
  }

  private buildDateRange(filter: DashboardFilter) {
    const from = filter.from || '2026-06-01';
    const to = filter.to || '2026-12-31';
    return { from, to };
  }

  async getDashboardOverview(actor: AuthUser, filter: DashboardFilter) {
    const cacheKey = `dash:overview:${JSON.stringify(filter)}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) return JSON.parse(cached);

    const { from, to } = this.buildDateRange(filter);

    const orderWhere: string[] = [`o.start_date BETWEEN $1::date AND $2::date`];
    const params: unknown[] = [from, to];
    if (filter.utmSource) {
      params.push(filter.utmSource);
      orderWhere.push(`COALESCE(s.utm_source, 'direct') = $${params.length}`);
    }
    if (filter.district) {
      params.push(filter.district);
      orderWhere.push(`o.district = $${params.length}`);
    }
    if (filter.category) {
      params.push(filter.category);
      orderWhere.push(
        `EXISTS (SELECT 1 FROM order_item oi JOIN product_model pm ON pm.id = oi.model_id JOIN category c ON c.id = pm.category_id WHERE oi.order_id = o.id AND c.slug = $${params.length})`,
      );
    }

    const whereSql = orderWhere.join(' AND ');

    const [
      kpiRes,
      revenueSeriesRes,
      utilizationRes,
      geoRes,
      funnelRes,
      channelsRes,
      roiRes,
      damageRes,
      securityRes,
    ] = await Promise.all([
      // 1. KPI Summary
      this.db.queryReport(
        `SELECT
           COALESCE(SUM(o.total_rent + o.late_fee + o.compensation_amount) FILTER (WHERE o.status NOT IN ('EXPIRED','PENDING_PAYMENT')), 0)::bigint AS total_revenue,
           COUNT(*) FILTER (WHERE o.status NOT IN ('EXPIRED','PENDING_PAYMENT'))::int AS total_orders,
           COUNT(*) FILTER (WHERE o.status = 'OVERDUE')::int AS overdue_orders,
           COUNT(*) FILTER (WHERE o.status IN ('CANCELLED','LATE_CANCEL','NO_SHOW'))::int AS cancelled_orders
         FROM rental_order o
         LEFT JOIN utm_session s ON s.id = o.utm_session_id
        WHERE ${whereSql}`,
        params,
      ),
      // 2. Time-series revenue & orders
      this.db.queryReport(
        `SELECT to_char(o.start_date, 'YYYY-MM-DD') AS day,
                COUNT(*)::int AS orders,
                COALESCE(SUM(o.total_rent) FILTER (WHERE o.status NOT IN ('EXPIRED','PENDING_PAYMENT')), 0)::bigint AS revenue
           FROM rental_order o
           LEFT JOIN utm_session s ON s.id = o.utm_session_id
          WHERE ${whereSql}
          GROUP BY o.start_date ORDER BY o.start_date ASC`,
        params,
      ),
      // 3. Asset Utilization Heatmap / by Category & Model
      this.db.queryReport(
        `SELECT pm.id AS model_id, pm.name AS model_name, c.name AS category_name,
                COUNT(DISTINCT au.id)::int AS unit_count,
                COALESCE(SUM(du.rented_slots), 0)::int AS rented_slots,
                GREATEST(1, COUNT(DISTINCT au.id) * 60)::int AS capacity_slots,
                ROUND(LEAST(100.0, (COALESCE(SUM(du.rented_slots), 0)::numeric * 100.0) / GREATEST(1, COUNT(DISTINCT au.id) * 60)), 1) AS utilization_pct,
                COALESCE(SUM(du.rent_revenue), 0)::bigint AS rent_revenue
           FROM product_model pm
           JOIN category c ON c.id = pm.category_id
           LEFT JOIN asset_unit au ON au.model_id = pm.id
           LEFT JOIN daily_unit_usage du ON du.model_id = pm.id AND du.day BETWEEN $1::date AND $2::date
          GROUP BY pm.id, pm.name, c.name
          ORDER BY utilization_pct DESC LIMIT 20`,
        [from, to],
      ),
      // 4. Geo-map HCMC districts
      this.db.queryReport(
        `SELECT o.district,
                COUNT(*)::int AS orders_count,
                COALESCE(SUM(o.total_rent), 0)::bigint AS revenue,
                AVG(o.lat) AS lat, AVG(o.lng) AS lng
           FROM rental_order o
           LEFT JOIN utm_session s ON s.id = o.utm_session_id
          WHERE ${whereSql} AND o.district IS NOT NULL
          GROUP BY o.district ORDER BY orders_count DESC`,
        params,
      ),
      // 5. Conversion Funnel
      this.db.queryReport(
        `SELECT
           COALESCE(SUM(sessions_count), 0)::int AS sessions,
           COALESCE(SUM(product_views), 0)::int AS product_views,
           COALESCE(SUM(add_to_carts), 0)::int AS add_to_carts,
           COALESCE(SUM(begin_checkouts), 0)::int AS begin_checkouts,
           COALESCE(SUM(purchases), 0)::int AS purchases
         FROM daily_channel_funnel
        WHERE day BETWEEN $1::date AND $2::date
          ${filter.utmSource ? 'AND utm_source = $3' : ''}`,
        filter.utmSource ? [from, to, filter.utmSource] : [from, to],
      ),
      // 6. Traffic Channels Attribution
      this.db.queryReport(
        `SELECT dcf.utm_source, dcf.utm_medium,
                SUM(dcf.sessions_count)::int AS sessions,
                SUM(dcf.purchases)::int AS orders,
                SUM(dcf.revenue)::bigint AS revenue,
                ROUND((SUM(dcf.purchases)::numeric * 100.0) / GREATEST(1, SUM(dcf.sessions_count)), 2) AS conversion_rate
           FROM daily_channel_funnel dcf
          WHERE dcf.day BETWEEN $1::date AND $2::date
          GROUP BY dcf.utm_source, dcf.utm_medium
          ORDER BY revenue DESC`,
        [from, to],
      ),
      // 7. ROI & Payback by Model / Unit
      this.db.queryReport(
        `SELECT pm.id AS model_id, pm.name AS model_name,
                COALESCE(SUM(DISTINCT au.purchase_cost), 0)::bigint AS capital_cost,
                COALESCE(SUM(oi.price_snapshot), 0)::bigint AS rent_revenue,
                COALESCE((SELECT SUM(ml.cost) FROM maintenance_log ml JOIN asset_unit au2 ON au2.id = ml.unit_id WHERE au2.model_id = pm.id), 0)::bigint AS maintenance_cost
           FROM product_model pm
           LEFT JOIN asset_unit au ON au.model_id = pm.id
           LEFT JOIN order_item oi ON oi.unit_id = au.id
          GROUP BY pm.id, pm.name
          ORDER BY rent_revenue DESC LIMIT 12`,
        [],
      ),
      // 8. Damage Rate by Customer Segment & Fulfillment
      this.db.queryReport(
        `SELECT c.customer_segment, o.fulfillment_pickup,
                COUNT(DISTINCT o.id)::int AS total_orders,
                COUNT(DISTINCT dr.id)::int AS damaged_orders,
                ROUND((COUNT(DISTINCT dr.id)::numeric * 100.0) / GREATEST(1, COUNT(DISTINCT o.id)), 2) AS damage_rate_pct
           FROM rental_order o
           JOIN customer c ON c.user_id = o.customer_id
           LEFT JOIN order_item oi ON oi.order_id = o.id
           LEFT JOIN damage_report dr ON dr.order_item_id = oi.id
          WHERE ${whereSql}
          GROUP BY c.customer_segment, o.fulfillment_pickup
          ORDER BY damage_rate_pct DESC`,
        params,
      ),
      // 9. Operational Security Metrics & Open Alerts
      this.db.queryReport(
        `SELECT
           (SELECT COUNT(*)::int FROM login_attempt WHERE NOT success AND ts > now() - interval '7 days') AS failed_logins_7d,
           (SELECT COUNT(*)::int FROM payment_event WHERE NOT signature_valid) AS invalid_signatures,
           (SELECT COUNT(*)::int FROM referral_click WHERE NOT is_valid) AS invalid_referral_clicks,
           (SELECT COUNT(*)::int FROM payment_event WHERE process_result <> 'OK') AS payment_errors,
           (SELECT COUNT(*)::int FROM alert WHERE status = 'OPEN') AS open_alerts`,
      ),
    ]);

    const roiList = roiRes.rows.map((r) => {
      const cap = Math.max(1, Number(r.capital_cost));
      const netProfit = Number(r.rent_revenue) - Number(r.maintenance_cost);
      const roiPct = Number(((netProfit * 100) / cap).toFixed(1));
      const paybackProgress = Number(Math.min(100, (netProfit * 100) / cap).toFixed(1));
      return { ...r, net_profit: netProfit, roi_pct: roiPct, payback_pct: paybackProgress };
    });

    const payload = {
      kpi: kpiRes.rows[0],
      revenueSeries: revenueSeriesRes.rows,
      utilization: utilizationRes.rows,
      geo: geoRes.rows,
      funnel: funnelRes.rows[0],
      channels: channelsRes.rows,
      roi: roiList,
      damageRate: damageRes.rows,
      security: securityRes.rows[0],
    };

    // Audit dashboard view
    await this.db
      .query(`INSERT INTO audit_log(entity, action, new_value, actor_id) VALUES ('DASHBOARD', 'VIEW', $1, $2)`, [
        JSON.stringify(filter),
        actor.sub,
      ])
      .catch(() => undefined);

    await this.redis.set(cacheKey, JSON.stringify(payload), 60);
    return payload;
  }

  async listAlerts() {
    const res = await this.db.query(`SELECT * FROM alert ORDER BY created_at DESC LIMIT 50`);
    const loginWaves = await this.db.query(
      `SELECT email, ip_hash, COUNT(*)::int AS attempts, MAX(ts) AS last_attempt
         FROM login_attempt WHERE NOT success
        GROUP BY email, ip_hash HAVING COUNT(*) >= 5
        ORDER BY attempts DESC LIMIT 20`,
    );
    return { alerts: res.rows, suspiciousLogins: loginWaves.rows };
  }

  async resolveAlert(id: number) {
    await this.db.query(`UPDATE alert SET status = 'RESOLVED', resolved_at = now() WHERE id = $1`, [id]);
    return { id, status: 'RESOLVED' };
  }

  async listAuditLogs() {
    const res = await this.db.query(
      `SELECT a.*, u.email AS actor_email
         FROM audit_log a LEFT JOIN app_user u ON u.id = a.actor_id
        ORDER BY a.at DESC LIMIT 100`,
    );
    return res.rows;
  }

  async listAdminOrders(status?: string) {
    const params: unknown[] = [];
    const where = status ? `WHERE o.status = $1` : '';
    if (status) params.push(status);
    const res = await this.db.query(
      `SELECT o.id, o.public_order_code, o.status, o.start_date, o.start_shift, o.slot_count,
              o.total_rent, o.delivery_fee, o.deposit_total, o.pay_on_receive_deposit, o.district,
              o.fulfillment_pickup, o.created_at, u.full_name AS customer_name, u.email AS customer_email
         FROM rental_order o
         JOIN app_user u ON u.id = o.customer_id
         ${where}
        ORDER BY o.created_at DESC LIMIT 100`,
      params,
    );
    return res.rows;
  }

  async listInventoryUnits() {
    const res = await this.db.query(
      `SELECT au.id, au.serial, au.barcode, au.status, au.purchase_date, au.purchase_cost, au.rent_count,
              pm.id AS model_id, pm.name AS model_name, pm.sku, c.name AS category_name
         FROM asset_unit au
         JOIN product_model pm ON pm.id = au.model_id
         JOIN category c ON c.id = pm.category_id
        ORDER BY pm.id ASC, au.id ASC`,
    );
    return res.rows;
  }

  async createClosedDay(actor: AuthUser, body: { date: string; scope: 'FULL_DAY' | 'MORNING' | 'AFTERNOON'; reason: string }) {
    const res = await this.db.query(
      `INSERT INTO closed_day(branch_id, closed_date, scope, reason, declared_by)
       VALUES ($1, $2::date, $3, $4, $5)
       ON CONFLICT (branch_id, closed_date, scope) DO UPDATE SET reason = EXCLUDED.reason
       RETURNING *`,
      [actor.branchId || 1, body.date, body.scope, body.reason, actor.sub],
    );
    const impacted = await this.db.query(
      `SELECT public_order_code, status, start_date, return_at
         FROM rental_order
        WHERE status = 'CONFIRMED'
          AND (start_date = $1::date OR DATE(return_at AT TIME ZONE 'Asia/Ho_Chi_Minh') = $1::date)`,
      [body.date],
    );
    return { closedDay: res.rows[0], impactedOrders: impacted.rows };
  }

  async createVoucher(body: {
    code: string;
    discountType: 'PERCENT' | 'FIXED_AMOUNT';
    value: number;
    minOrderAmount?: number;
    maxUses?: number;
    validTo: string;
  }) {
    const res = await this.db.query(
      `INSERT INTO voucher(code, discount_type, value, min_order_amount, valid_to, max_uses)
       VALUES (upper($1), $2, $3, $4, $5::timestamptz, $6) RETURNING *`,
      [body.code.trim(), body.discountType, body.value, body.minOrderAmount || 0, body.validTo, body.maxUses || 100],
    );
    return res.rows[0];
  }

  async listUsers() {
    const res = await this.db.query(
      `SELECT u.id, u.public_id, u.user_type, u.email, u.full_name, u.phone, u.role, u.status, u.email_verified, u.created_at,
              e.employee_code
         FROM app_user u LEFT JOIN employee e ON e.user_id = u.id
        ORDER BY u.user_type DESC, u.id ASC LIMIT 100`,
    );
    return res.rows;
  }

  async createEmployee(actor: AuthUser, body: { email: string; fullName: string; phone: string; role: UserRole; employeeCode: string }) {
    if (!['ADMIN', 'OWNER', 'CSKH', 'SHIPPER'].includes(body.role)) {
      throw new BadRequestException('Vai trò nhân viên không hợp lệ');
    }
    const tempPass = randomTokenBase64Url(12);
    const hash = await hashPasswordArgon2id(tempPass);
    return this.db.withTransaction({ userId: actor.sub, role: actor.role, branchId: actor.branchId }, async (client) => {
      const uRes = await client.query(
        `INSERT INTO app_user(user_type, email, password_hash, email_verified, full_name, phone, role, branch_id, status)
         VALUES ('EMPLOYEE', $1, $2, true, $3, $4, $5, $6, 'ACTIVE') RETURNING id, email, role`,
        [body.email.trim().toLowerCase(), hash, body.fullName, body.phone, body.role, actor.branchId || 1],
      );
      const uid = uRes.rows[0].id;
      await client.query(`INSERT INTO employee(user_id, employee_code) VALUES ($1, $2)`, [uid, body.employeeCode]);
      await client.query(`INSERT INTO role_assignment(employee_id, role_name, assigned_by) VALUES ($1, $2, $3)`, [
        uid,
        body.role,
        actor.sub,
      ]);
      return { ...uRes.rows[0], tempPassword: tempPass };
    });
  }

  /**
   * BR-13 & SEC-22: Admin cannot modify their own role or disable themselves;
   * demoting/disabling an Admin requires active Admin count > min_active_admin (default 2).
   */
  async updateEmployeeRole(actor: AuthUser, targetUserId: number, newRole: UserRole) {
    if (actor.sub === targetUserId) {
      throw new ForbiddenException('Admin không được tự đổi vai trò của chính mình (BR-13)');
    }
    if (!['ADMIN', 'OWNER', 'CSKH', 'SHIPPER'].includes(newRole)) {
      throw new BadRequestException('Vai trò không hợp lệ');
    }
    return this.db.withTransaction({ userId: actor.sub, role: actor.role, branchId: actor.branchId }, async (client) => {
      const targetRes = await client.query(`SELECT id, role, status FROM app_user WHERE id = $1 FOR UPDATE`, [targetUserId]);
      if (!targetRes.rowCount) throw new BadRequestException('Không tìm thấy nhân viên');
      const target = targetRes.rows[0];

      if (target.role === 'ADMIN' && target.status === 'ACTIVE' && newRole !== 'ADMIN') {
        const minRes = await client.query(`SELECT COALESCE(int_value, 2)::int AS min_adm FROM app_setting WHERE key = 'min_active_admin'`);
        const minAdm = minRes.rows[0]?.min_adm ?? 2;
        const cntRes = await client.query(`SELECT count(*)::int AS cnt FROM app_user WHERE role = 'ADMIN' AND status = 'ACTIVE'`);
        if (cntRes.rows[0].cnt <= minAdm) {
          throw new BadRequestException(`Số Admin đang hoạt động (${cntRes.rows[0].cnt}) không đủ để hạ quyền (tối thiểu ${minAdm})`);
        }
      }

      await client.query(`UPDATE app_user SET role = $1, updated_at = now() WHERE id = $2`, [newRole, targetUserId]);
      await client.query(`INSERT INTO role_assignment(employee_id, role_name, assigned_by) VALUES ($1, $2, $3)`, [
        targetUserId,
        newRole,
        actor.sub,
      ]);
      await client.query(
        `INSERT INTO audit_log(entity, entity_id, action, old_value, new_value, actor_id)
         VALUES ('USER_ROLE', $1, 'CHANGE_ROLE', $2, $3, $4)`,
        [targetUserId, JSON.stringify({ role: target.role }), JSON.stringify({ role: newRole }), actor.sub],
      );
      return { userId: targetUserId, previousRole: target.role, newRole };
    });
  }

  async exportRevenueCsv(from = '2026-06-01', to = '2026-12-31'): Promise<string> {
    const res = await this.db.queryReport(
      `SELECT public_order_code, start_date, status, district, total_rent, delivery_fee, late_fee, compensation_amount, total_amount, utm_source
         FROM vw_sales_analytics
        WHERE start_date BETWEEN $1::date AND $2::date
        ORDER BY start_date DESC`,
      [from, to],
    );
    const header = 'public_order_code,start_date,status,district,total_rent,delivery_fee,late_fee,compensation_amount,total_amount,utm_source';
    const rows = res.rows.map((r) =>
      [r.public_order_code, r.start_date?.toISOString?.()?.slice(0, 10) || r.start_date, r.status, `"${r.district || ''}"`, r.total_rent, r.delivery_fee, r.late_fee, r.compensation_amount, r.total_amount, r.utm_source].join(','),
    );
    return [header, ...rows].join('\n');
  }
}

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('dashboard/overview')
  @RequirePermissions('VIEW_DASHBOARD')
  overview(
    @Req() req: Request & { user: AuthUser },
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('category') category?: string,
    @Query('utmSource') utmSource?: string,
    @Query('district') district?: string,
  ) {
    return this.adminService.getDashboardOverview(req.user, { from, to, category, utmSource, district });
  }

  @Get('dashboard/utilization')
  @RequirePermissions('VIEW_DASHBOARD')
  async utilization(@Req() req: Request & { user: AuthUser }, @Query() q: DashboardFilter) {
    return (await this.adminService.getDashboardOverview(req.user, q)).utilization;
  }

  @Get('dashboard/roi')
  @RequirePermissions('VIEW_DASHBOARD')
  async roi(@Req() req: Request & { user: AuthUser }, @Query() q: DashboardFilter) {
    return (await this.adminService.getDashboardOverview(req.user, q)).roi;
  }

  @Get('dashboard/damage-rate')
  @RequirePermissions('VIEW_DASHBOARD')
  async damageRate(@Req() req: Request & { user: AuthUser }, @Query() q: DashboardFilter) {
    return (await this.adminService.getDashboardOverview(req.user, q)).damageRate;
  }

  @Get('alerts')
  @Roles('ADMIN', 'OWNER', 'CSKH')
  alerts() {
    return this.adminService.listAlerts();
  }

  @Post('alerts/:id/resolve')
  @Roles('ADMIN', 'OWNER', 'CSKH')
  resolveAlert(@Param('id') id: string) {
    return this.adminService.resolveAlert(Number(id));
  }

  @Get('audit-logs')
  @Roles('ADMIN', 'OWNER')
  auditLogs() {
    return this.adminService.listAuditLogs();
  }

  @Get('orders')
  @Roles('ADMIN', 'OWNER', 'CSKH')
  orders(@Query('status') status?: string) {
    return this.adminService.listAdminOrders(status);
  }

  @Get('inventory')
  @Roles('ADMIN', 'OWNER', 'CSKH')
  inventory() {
    return this.adminService.listInventoryUnits();
  }

  @Post('closed-days')
  @RequirePermissions('MANAGE_POLICY')
  closedDay(@Req() req: Request & { user: AuthUser }, @Body() body: any) {
    return this.adminService.createClosedDay(req.user, body);
  }

  @Post('vouchers')
  @RequirePermissions('MANAGE_CATALOG')
  createVoucher(@Body() body: any) {
    return this.adminService.createVoucher(body);
  }

  @Get('users')
  @RequirePermissions('MANAGE_USERS')
  users() {
    return this.adminService.listUsers();
  }

  @Post('employees')
  @RequirePermissions('MANAGE_USERS')
  createEmployee(@Req() req: Request & { user: AuthUser }, @Body() body: any) {
    return this.adminService.createEmployee(req.user, body);
  }

  @Put('users/:id/roles')
  @RequirePermissions('MANAGE_USERS')
  updateRole(
    @Req() req: Request & { user: AuthUser },
    @Param('id') id: string,
    @Body('role') role: UserRole,
  ) {
    return this.adminService.updateEmployeeRole(req.user, Number(id), role);
  }

  @Get('reports/export')
  @Roles('ADMIN', 'OWNER')
  async exportCsv(@Query('from') from: string, @Query('to') to: string, @Res() res: Response) {
    const csv = await this.adminService.exportRevenueCsv(from, to);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="techcamp-reconciliation.csv"');
    res.send('\uFEFF' + csv);
  }
}
