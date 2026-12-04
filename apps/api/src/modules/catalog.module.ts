import { Controller, Get, Injectable, NotFoundException, Param, Query } from '@nestjs/common';
import {
  calculateUnitBaseRent,
  dateShiftToSlot,
  getRentalWindow,
  ShiftType,
  slotToDateShift,
} from '@rental/shared';
import { DatabaseService } from '../common/database/database.service';

@Injectable()
export class CatalogService {
  constructor(private readonly db: DatabaseService) {}

  async listCategories() {
    const res = await this.db.query(
      `SELECT c.id, c.name, c.slug, c.sort_order, COUNT(pm.id)::int AS model_count
         FROM category c
         LEFT JOIN product_model pm ON pm.category_id = c.id AND pm.is_active = true
        GROUP BY c.id
        ORDER BY c.sort_order ASC`,
    );
    return res.rows;
  }

  async listModels(query: {
    q?: string;
    category?: string;
    brand?: string;
    priceMin?: string;
    priceMax?: string;
    startDate?: string;
    startShift?: ShiftType;
    days?: string;
    sort?: string;
  }) {
    const params: unknown[] = [];
    const where: string[] = ['pm.is_active = true'];

    if (query.category) {
      params.push(query.category);
      where.push(`c.slug = $${params.length}`);
    }
    if (query.brand) {
      params.push(query.brand);
      where.push(`lower(pm.brand) = lower($${params.length})`);
    }
    if (query.q?.trim()) {
      params.push(query.q.trim().toLowerCase());
      where.push(`pm.search_vector LIKE '%' || immutable_unaccent($${params.length}) || '%'`);
    }
    if (query.priceMin) {
      params.push(Number(query.priceMin));
      where.push(`pr.price_day >= $${params.length}`);
    }
    if (query.priceMax) {
      params.push(Number(query.priceMax));
      where.push(`pr.price_day <= $${params.length}`);
    }

    let orderClause = 'pm.id ASC';
    if (query.sort === 'price_asc') orderClause = 'pr.price_day ASC';
    if (query.sort === 'price_desc') orderClause = 'pr.price_day DESC';
    if (query.sort === 'rating') orderClause = 'avg_rating DESC, review_count DESC';

    let availabilityJoin = '';
    if (query.startDate && query.startShift && query.days) {
      const slotCount = Math.max(1, Math.round(Number(query.days) * 2));
      const win = getRentalWindow(query.startDate, query.startShift, slotCount, 0);
      params.push(win.startSlot);
      const pStart = params.length;
      params.push(win.endSlotExclusive);
      const pEnd = params.length;
      availabilityJoin = `
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::int AS available_units
            FROM asset_unit au
           WHERE au.model_id = pm.id
             AND au.status IN ('AVAILABLE', 'RESERVED', 'RENTED', 'OUT_FOR_DELIVERY', 'INSPECTION')
             AND NOT EXISTS (
               SELECT 1 FROM allocation al
                WHERE al.unit_id = au.id
                  AND al.period && int4range($${pStart}, $${pEnd} + pm.buffer_slots, '[)')
             )
        ) avail ON true
      `;
    } else {
      availabilityJoin = `
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::int AS available_units
            FROM asset_unit au
           WHERE au.model_id = pm.id AND au.status = 'AVAILABLE'
        ) avail ON true
      `;
    }

    const sql = `
      SELECT pm.id, pm.sku, pm.name, pm.brand, pm.slug, pm.description, pm.deposit_amount,
             pm.buffer_slots, pm.min_slots, pm.image_url, pm.seo_title,
             c.name AS category_name, c.slug AS category_slug,
             pr.price_day, pr.price_half_day, pr.price_week,
             COALESCE(avail.available_units, 0) AS available_units,
             COALESCE(rev.avg_rating, 5.0)::numeric(3,1) AS avg_rating,
             COALESCE(rev.review_count, 0)::int AS review_count,
             fs.sale_day_price AS flash_sale_price
        FROM product_model pm
        JOIN category c ON c.id = pm.category_id
        JOIN LATERAL (
          SELECT price_day, price_half_day, price_week
            FROM price_rule
           WHERE model_id = pm.id AND effective_from <= now()
           ORDER BY effective_from DESC LIMIT 1
        ) pr ON true
        ${availabilityJoin}
        LEFT JOIN LATERAL (
          SELECT AVG(rating) AS avg_rating, COUNT(*) AS review_count
            FROM review WHERE model_id = pm.id AND status = 'APPROVED'
        ) rev ON true
        LEFT JOIN LATERAL (
          SELECT sale_day_price FROM flash_sale
           WHERE model_id = pm.id AND now() BETWEEN start_at AND end_at AND sold < quota
           ORDER BY sale_day_price ASC LIMIT 1
        ) fs ON true
       WHERE ${where.join(' AND ')}
       ORDER BY ${orderClause}
    `;
    const res = await this.db.query(sql, params);

    const slotCount = query.days ? Math.max(1, Math.round(Number(query.days) * 2)) : null;
    return res.rows.map((row) => {
      const effectiveDay = row.flash_sale_price ? Number(row.flash_sale_price) : Number(row.price_day);
      const quotePreview =
        slotCount && slotCount >= Number(row.min_slots)
          ? calculateUnitBaseRent(slotCount, effectiveDay, row.flash_sale_price ? null : Number(row.price_half_day), Number(row.price_week)).rent
          : null;
      return { ...row, quote_preview: quotePreview };
    });
  }

  async getModelDetail(slugOrId: string) {
    const isNumeric = /^\d+$/.test(slugOrId);
    const res = await this.db.query(
      `SELECT pm.*, c.name AS category_name, c.slug AS category_slug,
              pr.price_day, pr.price_half_day, pr.price_week,
              fs.id AS flash_sale_id, fs.sale_day_price, fs.end_at AS flash_sale_end_at,
              (SELECT COUNT(*)::int FROM asset_unit au WHERE au.model_id = pm.id AND au.status = 'AVAILABLE') AS total_units
         FROM product_model pm
         JOIN category c ON c.id = pm.category_id
         JOIN LATERAL (
           SELECT price_day, price_half_day, price_week
             FROM price_rule WHERE model_id = pm.id AND effective_from <= now()
            ORDER BY effective_from DESC LIMIT 1
         ) pr ON true
         LEFT JOIN LATERAL (
           SELECT id, sale_day_price, end_at FROM flash_sale
            WHERE model_id = pm.id AND now() BETWEEN start_at AND end_at AND sold < quota LIMIT 1
         ) fs ON true
        WHERE ${isNumeric ? 'pm.id = $1' : 'pm.slug = $1'}`,
      [isNumeric ? Number(slugOrId) : slugOrId],
    );
    if (!res.rowCount) {
      throw new NotFoundException('Không tìm thấy thiết bị');
    }
    const model = res.rows[0];
    const reviewsRes = await this.db.query(
      `SELECT r.id, r.rating, r.content, r.location_tag, r.store_reply, r.created_at,
              u.full_name AS author_name,
              COALESCE(json_agg(rp.photo_url) FILTER (WHERE rp.id IS NOT NULL), '[]') AS photos
         FROM review r
         JOIN app_user u ON u.id = r.customer_id
         LEFT JOIN review_photo rp ON rp.review_id = r.id
        WHERE r.model_id = $1 AND r.status = 'APPROVED'
        GROUP BY r.id, u.full_name
        ORDER BY r.created_at DESC LIMIT 20`,
      [model.id],
    );
    const combosRes = await this.db.query(
      `SELECT cb.* FROM combo cb
         JOIN combo_item ci ON ci.combo_id = cb.id
        WHERE ci.model_id = $1 AND cb.is_active = true`,
      [model.id],
    );
    return {
      ...model,
      reviews: reviewsRes.rows,
      combos: combosRes.rows,
    };
  }

  async getAvailabilityGrid(modelId: number, month?: string) {
    const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : new Date().toISOString().slice(0, 7);
    const [y, m] = targetMonth.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const firstDate = `${targetMonth}-01`;
    const lastDate = `${targetMonth}-${String(daysInMonth).padStart(2, '0')}`;

    const unitsRes = await this.db.query(
      `SELECT id FROM asset_unit WHERE model_id = $1 AND status NOT IN ('MAINTENANCE', 'RETIRED', 'LOST')`,
      [modelId],
    );
    const unitIds = unitsRes.rows.map((r) => Number(r.id));
    const totalUnits = unitIds.length;

    const startSlot = dateShiftToSlot(firstDate, 'MORNING');
    const endSlot = dateShiftToSlot(lastDate, 'AFTERNOON') + 1;

    const allocRes = totalUnits
      ? await this.db.query(
          `SELECT unit_id, lower(period) AS s, upper(period) AS e
             FROM allocation
            WHERE unit_id = ANY($1::bigint[])
              AND period && int4range($2, $3, '[)')
              AND (kind <> 'HOLD' OR hold_expires_at > now())`,
          [unitIds, startSlot, endSlot],
        )
      : { rows: [] };

    const closedRes = await this.db.query(
      `SELECT to_char(closed_date, 'YYYY-MM-DD') AS date, scope
         FROM closed_day WHERE closed_date BETWEEN $1::date AND $2::date`,
      [firstDate, lastDate],
    );

    const grid = [];
    for (let slot = startSlot; slot < endSlot; slot++) {
      const info = slotToDateShift(slot);
      const busyUnits = new Set(
        allocRes.rows
          .filter((a) => slot >= Number(a.s) && slot < Number(a.e))
          .map((a) => Number(a.unit_id)),
      );
      const isClosed = closedRes.rows.some(
        (c) => c.date === info.date && (c.scope === 'FULL_DAY' || c.scope === info.shift),
      );
      grid.push({
        slot,
        date: info.date,
        shift: info.shift,
        startTime: info.startTime,
        endTime: info.endTime,
        totalUnits,
        availableUnits: isClosed ? 0 : Math.max(0, totalUnits - busyUnits.size),
        isClosed,
      });
    }
    return { modelId, month: targetMonth, totalUnits, grid };
  }

  async listCombos() {
    const res = await this.db.query(
      `SELECT c.*,
              json_agg(json_build_object('modelId', pm.id, 'name', pm.name, 'slug', pm.slug, 'qty', ci.quantity, 'depositAmount', pm.deposit_amount)) AS items
         FROM combo c
         JOIN combo_item ci ON ci.combo_id = c.id
         JOIN product_model pm ON pm.id = ci.model_id
        WHERE c.is_active = true
        GROUP BY c.id ORDER BY c.id ASC`,
    );
    return res.rows;
  }

  async listFlashSales() {
    const res = await this.db.query(
      `SELECT fs.*, pm.name AS model_name, pm.slug AS model_slug, pm.image_url, pr.price_day AS original_day_price
         FROM flash_sale fs
         JOIN product_model pm ON pm.id = fs.model_id
         JOIN LATERAL (
           SELECT price_day FROM price_rule WHERE model_id = pm.id ORDER BY effective_from DESC LIMIT 1
         ) pr ON true
        WHERE now() BETWEEN fs.start_at AND fs.end_at AND fs.sold < fs.quota`,
    );
    return res.rows;
  }

  async getLandingPage(slug: string) {
    const res = await this.db.query(`SELECT * FROM landing_page WHERE slug = $1 AND is_published = true`, [slug]);
    if (!res.rowCount) throw new NotFoundException('Landing page không tồn tại');
    const lp = res.rows[0];
    const modelIds: number[] = Array.isArray(lp.featured_model_ids) ? lp.featured_model_ids : [];
    const modelsRes = modelIds.length
      ? await this.db.query(
          `SELECT pm.id, pm.name, pm.slug, pm.image_url, pm.deposit_amount, pr.price_day, pr.price_week
             FROM product_model pm
             JOIN LATERAL (SELECT price_day, price_week FROM price_rule WHERE model_id = pm.id ORDER BY effective_from DESC LIMIT 1) pr ON true
            WHERE pm.id = ANY($1::bigint[])`,
          [modelIds],
        )
      : { rows: [] };
    return { ...lp, featuredModels: modelsRes.rows };
  }

  async listLandingPages() {
    const res = await this.db.query(`SELECT slug, title, meta_description, hero_subtitle FROM landing_page WHERE is_published = true ORDER BY id ASC`);
    return res.rows;
  }
}

@Controller()
export class CatalogController {
  constructor(
    private readonly catalogService: CatalogService,
    private readonly db: DatabaseService,
  ) {}

  @Get('health')
  async health() {
    const dbOk = await this.db.query('SELECT 1').then(() => true).catch(() => false);
    return { status: dbOk ? 'ok' : 'degraded', db: dbOk, timestamp: new Date().toISOString() };
  }

  @Get('categories')
  listCategories() {
    return this.catalogService.listCategories();
  }

  @Get('models')
  listModels(
    @Query('q') q?: string,
    @Query('category') category?: string,
    @Query('brand') brand?: string,
    @Query('priceMin') priceMin?: string,
    @Query('priceMax') priceMax?: string,
    @Query('startDate') startDate?: string,
    @Query('startShift') startShift?: ShiftType,
    @Query('days') days?: string,
    @Query('sort') sort?: string,
  ) {
    return this.catalogService.listModels({ q, category, brand, priceMin, priceMax, startDate, startShift, days, sort });
  }

  @Get('models/:slugOrId')
  getModelDetail(@Param('slugOrId') slugOrId: string) {
    return this.catalogService.getModelDetail(slugOrId);
  }

  @Get('availability/grid')
  getAvailabilityGrid(@Query('modelId') modelId: string, @Query('month') month?: string) {
    return this.catalogService.getAvailabilityGrid(Number(modelId), month);
  }

  @Get('combos')
  listCombos() {
    return this.catalogService.listCombos();
  }

  @Get('flash-sales')
  listFlashSales() {
    return this.catalogService.listFlashSales();
  }

  @Get('landing-pages')
  listLandingPages() {
    return this.catalogService.listLandingPages();
  }

  @Get('landing-pages/:slug')
  getLandingPage(@Param('slug') slug: string) {
    return this.catalogService.getLandingPage(slug);
  }
}
