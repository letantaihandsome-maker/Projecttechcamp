import { BadRequestException, Body, Controller, Injectable, Post } from '@nestjs/common';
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
import {
  BUSINESS_DEFAULTS,
  calculateRentalQuote,
  FulfillmentType,
  haversineKm,
  ShiftType,
} from '@rental/shared';
import { DatabaseService } from '../common/database/database.service';

export class QuoteLineDto {
  @IsInt()
  modelId: number;

  @IsInt()
  @Min(1)
  qty: number;
}

export class QuoteDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuoteLineDto)
  items: QuoteLineDto[];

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
  @IsNumber()
  distanceKm?: number;

  @IsOptional()
  @IsString()
  voucherCode?: string;

  @IsOptional()
  @IsInt()
  comboId?: number;
}

@Injectable()
export class DistanceService {
  private readonly storeLat = Number(process.env.STORE_LAT || BUSINESS_DEFAULTS.STORE_LAT);
  private readonly storeLng = Number(process.env.STORE_LNG || BUSINESS_DEFAULTS.STORE_LNG);

  /**
   * Geocodes address via OpenStreetMap Nominatim and queries OSRM driving route;
   * falls back to 1.3 * Haversine if external map service is unreachable (Mục 4.4.3, 4.6.3).
   */
  async estimateDistanceKm(address: string): Promise<{
    distanceKm: number;
    lat: number;
    lng: number;
    source: 'OSRM' | 'HAVERSINE_FALLBACK';
  }> {
    let lat = 10.7905;
    let lng = 106.6902;

    try {
      const nomUrl = `${process.env.NOMINATIM_BASE_URL || 'https://nominatim.openstreetmap.org'}/search?format=json&limit=1&q=${encodeURIComponent(address + ', Ho Chi Minh City, Vietnam')}`;
      const nomRes = await fetch(nomUrl, {
        headers: { 'User-Agent': 'TechCampRental/1.0' },
        signal: AbortSignal.timeout(2500),
      });
      if (nomRes.ok) {
        const list = (await nomRes.json()) as Array<{ lat: string; lon: string }>;
        if (list.length > 0) {
          lat = Number(list[0].lat);
          lng = Number(list[0].lon);
        }
      }
    } catch {
      // deterministic HCMC district coordinate fallback based on address keywords
      const lower = address.toLowerCase();
      if (lower.includes('bình thạnh')) { lat = 10.8106; lng = 106.7091; }
      else if (lower.includes('quận 7')) { lat = 10.7340; lng = 106.7218; }
      else if (lower.includes('thủ đức')) { lat = 10.8494; lng = 106.7537; }
      else if (lower.includes('quận 3')) { lat = 10.7843; lng = 106.6844; }
      else if (lower.includes('bình chánh') || lower.includes('củ chi')) { lat = 10.95; lng = 106.55; }
    }

    try {
      const osrmUrl = `${process.env.OSRM_BASE_URL || 'https://router.project-osrm.org'}/route/v1/driving/${this.storeLng},${this.storeLat};${lng},${lat}?overview=false`;
      const osrmRes = await fetch(osrmUrl, { signal: AbortSignal.timeout(2500) });
      if (osrmRes.ok) {
        const body = (await osrmRes.json()) as { routes?: Array<{ distance: number }> };
        const meters = body.routes?.[0]?.distance;
        if (meters && meters > 0) {
          return {
            distanceKm: Number((meters / 1000).toFixed(2)),
            lat,
            lng,
            source: 'OSRM',
          };
        }
      }
    } catch {
      // Fallback to 1.3 * Haversine per Mục 4.6.3
    }

    const km = 1.3 * haversineKm(this.storeLat, this.storeLng, lat, lng);
    return {
      distanceKm: Number(Math.max(0.8, km).toFixed(2)),
      lat,
      lng,
      source: 'HAVERSINE_FALLBACK',
    };
  }
}

@Injectable()
export class PricingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly distanceService: DistanceService,
  ) {}

  async computeQuote(dto: QuoteDto) {
    const modelIds = dto.items.map((i) => i.modelId);
    const modelsRes = await this.db.query(
      `SELECT pm.id, pm.name, pm.min_slots, pm.deposit_amount,
              pr.price_day, pr.price_half_day, pr.price_week,
              fs.sale_day_price
         FROM product_model pm
         JOIN LATERAL (
           SELECT price_day, price_half_day, price_week FROM price_rule
            WHERE model_id = pm.id AND effective_from <= now() ORDER BY effective_from DESC LIMIT 1
         ) pr ON true
         LEFT JOIN LATERAL (
           SELECT sale_day_price FROM flash_sale
            WHERE model_id = pm.id AND now() BETWEEN start_at AND end_at AND sold < quota LIMIT 1
         ) fs ON true
        WHERE pm.id = ANY($1::bigint[])`,
      [modelIds],
    );

    const modelMap = new Map(modelsRes.rows.map((r) => [Number(r.id), r]));
    const quoteItems = dto.items.map((item) => {
      const m = modelMap.get(item.modelId);
      if (!m) throw new BadRequestException(`Model #${item.modelId} không tồn tại`);
      return {
        modelId: String(m.id),
        name: m.name,
        qty: item.qty,
        minShifts: Number(m.min_slots),
        priceDay: Number(m.price_day),
        priceHalfDay: Number(m.price_half_day),
        priceWeek: Number(m.price_week),
        depositAmount: Number(m.deposit_amount),
        flashSaleDayPrice: m.sale_day_price ? Number(m.sale_day_price) : null,
      };
    });

    const surchargesRes = await this.db.query(
      `SELECT name, to_char(from_date, 'YYYY-MM-DD') AS "fromDate", to_char(to_date, 'YYYY-MM-DD') AS "toDate", percent
         FROM season_surcharge WHERE is_active = true`,
    );

    let voucherInput = null;
    if (dto.voucherCode?.trim()) {
      const vRes = await this.db.query(
        `SELECT code, discount_type, value, max_discount_amount, min_order_amount, valid_from, valid_to, used, max_uses, is_active
           FROM voucher WHERE upper(code) = upper($1)`,
        [dto.voucherCode.trim()],
      );
      if (!vRes.rowCount) throw new BadRequestException('Mã giảm giá không tồn tại');
      const v = vRes.rows[0];
      if (!v.is_active || new Date(v.valid_to) < new Date() || new Date(v.valid_from) > new Date()) {
        throw new BadRequestException('Mã giảm giá đã hết hạn hoặc chưa đến thời gian áp dụng');
      }
      if (Number(v.used) >= Number(v.max_uses)) {
        throw new BadRequestException('Mã giảm giá đã hết lượt sử dụng');
      }
      voucherInput = {
        code: v.code,
        discountType: v.discount_type,
        value: Number(v.value),
        maxDiscountAmount: v.max_discount_amount ? Number(v.max_discount_amount) : undefined,
        minOrderAmount: Number(v.min_order_amount),
      };
    }

    let distanceKm = dto.distanceKm ?? 0;
    let geoInfo: { lat: number; lng: number; source: string } | null = null;
    if (
      (dto.fulfillmentPickup === 'HOME_DELIVERY' || dto.fulfillmentReturn === 'HOME_DELIVERY') &&
      dto.deliveryAddress?.trim() &&
      dto.distanceKm == null
    ) {
      const est = await this.distanceService.estimateDistanceKm(dto.deliveryAddress);
      distanceKm = est.distanceKm;
      geoInfo = { lat: est.lat, lng: est.lng, source: est.source };
    }

    const delivCfgRes = await this.db.query(`SELECT max_radius_km, rate_per_km FROM delivery_config WHERE branch_id = 1`);
    const maxRadiusKm = Number(delivCfgRes.rows[0]?.max_radius_km ?? BUSINESS_DEFAULTS.MAX_DELIVERY_RADIUS_KM);
    const ratePerKm = Number(delivCfgRes.rows[0]?.rate_per_km ?? BUSINESS_DEFAULTS.DELIVERY_RATE_PER_KM);

    try {
      const quote = calculateRentalQuote({
        items: quoteItems,
        startDate: dto.startDate,
        startShift: dto.startShift,
        slotCount: dto.slotCount,
        depositOnlineRatio: dto.depositOnlineRatio,
        fulfillmentPickup: dto.fulfillmentPickup,
        fulfillmentReturn: dto.fulfillmentReturn,
        distanceKm,
        deliveryRatePerKm: ratePerKm,
        maxDeliveryRadiusKm: maxRadiusKm,
        voucher: voucherInput,
        seasonSurcharges: surchargesRes.rows.map((s) => ({
          name: s.name,
          fromDate: s.fromDate,
          toDate: s.toDate,
          percent: Number(s.percent),
        })),
      });
      return { ...quote, distanceKm, geoInfo };
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Không thể tính báo giá');
    }
  }
}

@Controller()
export class PricingController {
  constructor(
    private readonly pricingService: PricingService,
    private readonly distanceService: DistanceService,
  ) {}

  @Post('pricing/quote')
  quote(@Body() dto: QuoteDto) {
    return this.pricingService.computeQuote(dto);
  }

  @Post('delivery/estimate')
  async estimateDelivery(@Body('address') address: string) {
    if (!address?.trim()) throw new BadRequestException('Vui lòng nhập địa chỉ giao hàng');
    const est = await this.distanceService.estimateDistanceKm(address);
    const maxRadius = Number(process.env.MAX_DELIVERY_RADIUS_KM || BUSINESS_DEFAULTS.MAX_DELIVERY_RADIUS_KM);
    const rate = Number(process.env.DELIVERY_RATE_PER_KM || BUSINESS_DEFAULTS.DELIVERY_RATE_PER_KM);
    const withinRadius = est.distanceKm <= maxRadius;
    return {
      ...est,
      withinRadius,
      maxRadiusKm: maxRadius,
      feeOneWay: withinRadius ? Math.round(est.distanceKm * rate) : null,
      feeTwoWay: withinRadius ? Math.round(est.distanceKm * rate * 2) : null,
    };
  }
}
