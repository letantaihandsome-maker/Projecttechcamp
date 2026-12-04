import { BUSINESS_DEFAULTS, FulfillmentType, ShiftType } from './types';
import { dateShiftToSlot, slotToDateShift } from './slots';

export interface SeasonSurchargeRule {
  name: string;
  fromDate: string;
  toDate: string;
  percent: number; // e.g. 20 means +20% on shifts inside range
}

export interface VoucherInput {
  code: string;
  discountType: 'PERCENT' | 'FIXED_AMOUNT';
  value: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number;
}

export interface QuoteItemInput {
  modelId: string;
  name: string;
  qty: number;
  minShifts: number;
  priceDay: number;
  priceHalfDay?: number | null;
  priceWeek: number;
  depositAmount: number;
  flashSaleDayPrice?: number | null;
}

export interface QuoteRequestInput {
  items: QuoteItemInput[];
  startDate: string;
  startShift: ShiftType;
  slotCount: number;
  depositOnlineRatio: number; // 0.3 .. 1.0
  fulfillmentPickup: FulfillmentType;
  fulfillmentReturn: FulfillmentType;
  distanceKm?: number;
  deliveryRatePerKm?: number;
  maxDeliveryRadiusKm?: number;
  comboDiscountAmount?: number;
  voucher?: VoucherInput | null;
  seasonSurcharges?: SeasonSurchargeRule[];
  kycReverifyThreshold?: number;
}

export interface QuoteItemBreakdown {
  modelId: string;
  name: string;
  qty: number;
  unitRent: number;
  lineRent: number;
  lineDeposit: number;
  effectiveDayPrice: number;
  effectiveHalfDayPrice: number;
}

export interface QuoteResult {
  days: number;
  slotCount: number;
  items: QuoteItemBreakdown[];
  baseRent: number;
  surchargeTotal: number;
  comboDiscount: number;
  voucherDiscount: number;
  netRent: number;
  deliveryFee: number;
  deliveryLegs: number;
  totalDeposit: number;
  depositOnlineRatio: number;
  onlineDeposit: number;
  payOnReceiveDeposit: number;
  payNowTotal: number;
  orderGrandValue: number;
  needFaceReverify: boolean;
}

/**
 * Computes base rent for a single unit over slotCount shifts (Mục 3.5.1 & 4.6.1).
 */
export function calculateUnitBaseRent(
  slotCount: number,
  priceDay: number,
  priceHalfDay: number | null | undefined,
  priceWeek: number,
): { rent: number; effectiveHalfDayPrice: number } {
  const half = priceHalfDay ?? Math.round(priceDay * BUSINESS_DEFAULTS.HALF_DAY_RATIO);
  const days = slotCount / 2;
  const weeks = Math.floor(days / 7);
  const remainder = days - 7 * weeks;
  const fullDays = Math.floor(remainder);
  const hasHalf = Math.abs(remainder - fullDays - 0.5) < 1e-9 ? 1 : 0;
  const oddRent = Math.min(fullDays * priceDay + hasHalf * half, priceWeek);
  return {
    rent: weeks * priceWeek + oddRent,
    effectiveHalfDayPrice: half,
  };
}

/**
 * Haversine great-circle distance in kilometers (Mục 4.6.3).
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function calculateDeliveryFee(
  fulfillmentPickup: FulfillmentType,
  fulfillmentReturn: FulfillmentType,
  distanceKm = 0,
  ratePerKm: number = BUSINESS_DEFAULTS.DELIVERY_RATE_PER_KM,
  maxRadiusKm: number = BUSINESS_DEFAULTS.MAX_DELIVERY_RADIUS_KM,
): { deliveryFee: number; legs: number } {
  const legs =
    (fulfillmentPickup === 'HOME_DELIVERY' ? 1 : 0) +
    (fulfillmentReturn === 'HOME_DELIVERY' ? 1 : 0);
  if (legs === 0) {
    return { deliveryFee: 0, legs: 0 };
  }
  if (distanceKm > maxRadiusKm) {
    throw new Error(`Địa chỉ ngoài bán kính phục vụ tối đa ${maxRadiusKm} km`);
  }
  const deliveryFee = Math.round(ratePerKm * Math.max(0, distanceKm) * legs);
  return { deliveryFee, legs };
}

/**
 * Full rental quote engine matching Mục 3.5.1, 4.6.1, and BR-02 / BR-04 / BR-12.
 */
export function calculateRentalQuote(input: QuoteRequestInput): QuoteResult {
  if (!input.items.length) {
    throw new Error('Giỏ hàng trống');
  }
  if (input.slotCount < 1 || !Number.isInteger(input.slotCount)) {
    throw new Error('Số ca thuê phải là số nguyên dương');
  }
  const ratio = Number(input.depositOnlineRatio);
  if (
    Number.isNaN(ratio) ||
    ratio < BUSINESS_DEFAULTS.MIN_DEPOSIT_ONLINE_RATIO ||
    ratio > BUSINESS_DEFAULTS.MAX_DEPOSIT_ONLINE_RATIO
  ) {
    throw new Error('Tỷ lệ cọc online phải từ 30% đến 100%');
  }

  const startSlot = dateShiftToSlot(input.startDate, input.startShift);
  const shiftDates: string[] = [];
  for (let s = 0; s < input.slotCount; s++) {
    shiftDates.push(slotToDateShift(startSlot + s).date);
  }

  let baseRent = 0;
  let totalDeposit = 0;
  const itemBreakdowns: QuoteItemBreakdown[] = [];

  for (const item of input.items) {
    if (input.slotCount < item.minShifts) {
      throw new Error(
        `Thiết bị ${item.name} yêu cầu thuê tối thiểu ${item.minShifts / 2} ngày (${item.minShifts} ca)`,
      );
    }
    const effectiveDayPrice = item.flashSaleDayPrice ?? item.priceDay;
    const effectiveHalf =
      item.flashSaleDayPrice != null
        ? Math.round(item.flashSaleDayPrice * BUSINESS_DEFAULTS.HALF_DAY_RATIO)
        : item.priceHalfDay;

    const { rent: unitRent, effectiveHalfDayPrice } = calculateUnitBaseRent(
      input.slotCount,
      effectiveDayPrice,
      effectiveHalf,
      item.priceWeek,
    );
    const lineRent = unitRent * item.qty;
    const lineDeposit = item.depositAmount * item.qty;
    baseRent += lineRent;
    totalDeposit += lineDeposit;

    itemBreakdowns.push({
      modelId: item.modelId,
      name: item.name,
      qty: item.qty,
      unitRent,
      lineRent,
      lineDeposit,
      effectiveDayPrice,
      effectiveHalfDayPrice,
    });
  }

  // Seasonal surcharge across shifts in the booking window
  let surchargeTotal = 0;
  if (input.seasonSurcharges?.length) {
    const perShiftBase = baseRent / input.slotCount;
    for (const d of shiftDates) {
      let maxPercentForDay = 0;
      for (const rule of input.seasonSurcharges) {
        if (d >= rule.fromDate && d <= rule.toDate && rule.percent > maxPercentForDay) {
          maxPercentForDay = rule.percent;
        }
      }
      if (maxPercentForDay > 0) {
        surchargeTotal += Math.round(perShiftBase * (maxPercentForDay / 100));
      }
    }
  }

  const rentBeforeDiscounts = baseRent + surchargeTotal;
  const comboDiscount = Math.min(Math.max(0, input.comboDiscountAmount ?? 0), rentBeforeDiscounts);
  const afterCombo = rentBeforeDiscounts - comboDiscount;

  let voucherDiscount = 0;
  if (input.voucher) {
    if (input.voucher.minOrderAmount && afterCombo < input.voucher.minOrderAmount) {
      throw new Error(
        `Đơn thuê chưa đạt tối thiểu ${input.voucher.minOrderAmount.toLocaleString('vi-VN')}đ để áp voucher`,
      );
    }
    if (input.voucher.discountType === 'PERCENT') {
      voucherDiscount = Math.round((afterCombo * input.voucher.value) / 100);
      if (input.voucher.maxDiscountAmount) {
        voucherDiscount = Math.min(voucherDiscount, input.voucher.maxDiscountAmount);
      }
    } else {
      voucherDiscount = Math.round(input.voucher.value);
    }
    voucherDiscount = Math.min(voucherDiscount, afterCombo);
  }

  const netRent = Math.max(0, afterCombo - voucherDiscount);

  const { deliveryFee, legs } = calculateDeliveryFee(
    input.fulfillmentPickup,
    input.fulfillmentReturn,
    input.distanceKm,
    input.deliveryRatePerKm,
    input.maxDeliveryRadiusKm,
  );

  const onlineDeposit = Math.ceil(totalDeposit * ratio);
  const payOnReceiveDeposit = totalDeposit - onlineDeposit;
  const payNowTotal = netRent + deliveryFee + onlineDeposit;
  const orderGrandValue = netRent + totalDeposit;
  const threshold = input.kycReverifyThreshold ?? BUSINESS_DEFAULTS.KYC_REVERIFY_THRESHOLD;

  return {
    days: input.slotCount / 2,
    slotCount: input.slotCount,
    items: itemBreakdowns,
    baseRent,
    surchargeTotal,
    comboDiscount,
    voucherDiscount,
    netRent,
    deliveryFee,
    deliveryLegs: legs,
    totalDeposit,
    depositOnlineRatio: ratio,
    onlineDeposit,
    payOnReceiveDeposit,
    payNowTotal,
    orderGrandValue,
    needFaceReverify: orderGrandValue >= threshold,
  };
}

/**
 * BR-06: Free cancellation >= 24h before pickup (100% rent + 100% paid deposit);
 * < 24h or no-show retains 50% rent and refunds 100% paid deposit.
 */
export function calculateCancellationSettlement(params: {
  netRent: number;
  paidDeposit: number;
  pickupAt: Date;
  cancelledAt: Date;
  isNoShow?: boolean;
}): {
  type: 'CANCELLED' | 'LATE_CANCEL' | 'NO_SHOW';
  retainedRentFee: number;
  refundRentAmount: number;
  refundDepositAmount: number;
  totalRefundAmount: number;
} {
  const diffHours = (params.pickupAt.getTime() - params.cancelledAt.getTime()) / (1000 * 60 * 60);
  const isTimely = !params.isNoShow && diffHours >= BUSINESS_DEFAULTS.CANCEL_FREE_BEFORE_HOURS;

  if (isTimely) {
    return {
      type: 'CANCELLED',
      retainedRentFee: 0,
      refundRentAmount: params.netRent,
      refundDepositAmount: params.paidDeposit,
      totalRefundAmount: params.netRent + params.paidDeposit,
    };
  }
  const retained = Math.round(params.netRent * BUSINESS_DEFAULTS.LATE_CANCEL_FEE_RATIO);
  const refundRent = params.netRent - retained;
  return {
    type: params.isNoShow ? 'NO_SHOW' : 'LATE_CANCEL',
    retainedRentFee: retained,
    refundRentAmount: refundRent,
    refundDepositAmount: params.paidDeposit,
    totalRefundAmount: refundRent + params.paidDeposit,
  };
}

/**
 * BR-05: 60-minute grace period; each late shift (or partial shift, 6h block)
 * is billed at halfDayPrice * lateMultiplier (default 1.5).
 */
export function calculateLateFee(params: {
  dueAt: Date;
  returnedAt: Date;
  totalHalfDayPrice: number;
  graceMinutes?: number;
  lateMultiplier?: number;
}): { lateMinutes: number; lateShifts: number; lateFee: number } {
  const grace = params.graceMinutes ?? BUSINESS_DEFAULTS.GRACE_RETURN_MINUTES;
  const multiplier = params.lateMultiplier ?? BUSINESS_DEFAULTS.LATE_FEE_MULTIPLIER;
  const diffMinutes = Math.floor((params.returnedAt.getTime() - params.dueAt.getTime()) / (1000 * 60));
  if (diffMinutes <= grace) {
    return { lateMinutes: Math.max(0, diffMinutes), lateShifts: 0, lateFee: 0 };
  }
  const chargeableMinutes = diffMinutes - grace;
  const lateShifts = Math.ceil(chargeableMinutes / (6 * 60));
  const lateFee = Math.round(lateShifts * params.totalHalfDayPrice * multiplier);
  return { lateMinutes: diffMinutes, lateShifts, lateFee };
}
