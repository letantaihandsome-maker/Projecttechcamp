import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateUnitBaseRent,
  calculateRentalQuote,
  calculateCancellationSettlement,
  calculateLateFee,
  haversineKm,
  dateShiftToSlot,
  slotToDateShift,
  getRentalWindow,
} from './index';

describe('Slot and shift mapping', () => {
  it('maps date and shift round-trip accurately', () => {
    const s1 = dateShiftToSlot('2026-06-10', 'MORNING');
    const s2 = dateShiftToSlot('2026-06-10', 'AFTERNOON');
    assert.equal(s2, s1 + 1);
    assert.deepEqual(slotToDateShift(s1).shift, 'MORNING');
    assert.deepEqual(slotToDateShift(s1).date, '2026-06-10');
    assert.deepEqual(slotToDateShift(s2).shift, 'AFTERNOON');
  });

  it('computes 1.5-day rental window starting morning', () => {
    const win = getRentalWindow('2026-06-10', 'MORNING', 3, 1);
    assert.equal(win.pickupDate, '2026-06-10');
    assert.equal(win.pickupTime, '07:00');
    assert.equal(win.returnDate, '2026-06-11');
    assert.equal(win.returnTime, '12:00');
    assert.equal(win.bufferEndSlotExclusive - win.startSlot, 4);
  });
});

describe('Pricing formula (Mục 3.5.1)', () => {
  it('matches all spec table examples (300k/day, 180k/half, 1.5M/week)', () => {
    assert.equal(calculateUnitBaseRent(2, 300_000, 180_000, 1_500_000).rent, 300_000); // 1 day
    assert.equal(calculateUnitBaseRent(3, 300_000, 180_000, 1_500_000).rent, 480_000); // 1.5 days
    assert.equal(calculateUnitBaseRent(4, 300_000, 180_000, 1_500_000).rent, 600_000); // 2 days
    assert.equal(calculateUnitBaseRent(13, 300_000, 180_000, 1_500_000).rent, 1_500_000); // 6.5 days capped at week
    assert.equal(calculateUnitBaseRent(19, 300_000, 180_000, 1_500_000).rent, 2_280_000); // 9.5 days
  });

  it('computes full quote, 30% online deposit, and 5M eKYC reverify threshold', () => {
    const quote = calculateRentalQuote({
      items: [
        {
          modelId: 'm1',
          name: 'Sony A7 III',
          qty: 1,
          minShifts: 2,
          priceDay: 450_000,
          priceWeek: 2_250_000,
          depositAmount: 5_000_000,
        },
      ],
      startDate: '2026-08-10',
      startShift: 'MORNING',
      slotCount: 3, // 1.5 days => 450k + 270k = 720k
      depositOnlineRatio: 0.3,
      fulfillmentPickup: 'HOME_DELIVERY',
      fulfillmentReturn: 'STORE_PICKUP',
      distanceKm: 5,
      voucher: { code: 'TEST10', discountType: 'PERCENT', value: 10 },
    });

    assert.equal(quote.baseRent, 720_000);
    assert.equal(quote.voucherDiscount, 72_000); // only reduces rent
    assert.equal(quote.netRent, 648_000);
    assert.equal(quote.deliveryFee, 60_000); // 5 km * 12k * 1 leg
    assert.equal(quote.totalDeposit, 5_000_000);
    assert.equal(quote.onlineDeposit, 1_500_000);
    assert.equal(quote.payOnReceiveDeposit, 3_500_000);
    assert.equal(quote.payNowTotal, 648_000 + 60_000 + 1_500_000);
    assert.equal(quote.needFaceReverify, true);
  });

  it('rejects delivery outside 10km radius', () => {
    assert.throws(() =>
      calculateRentalQuote({
        items: [
          {
            modelId: 'm1',
            name: 'Lều 4 người',
            qty: 1,
            minShifts: 2,
            priceDay: 150_000,
            priceWeek: 750_000,
            depositAmount: 500_000,
          },
        ],
        startDate: '2026-08-10',
        startShift: 'MORNING',
        slotCount: 2,
        depositOnlineRatio: 0.5,
        fulfillmentPickup: 'HOME_DELIVERY',
        fulfillmentReturn: 'HOME_DELIVERY',
        distanceKm: 11.2,
      }),
    );
  });
});

describe('Cancellation & Late fees & Distance', () => {
  it('applies 24h cancellation rule correctly', () => {
    const pickup = new Date('2026-08-15T07:00:00+07:00');
    const freeCancel = calculateCancellationSettlement({
      netRent: 1_000_000,
      paidDeposit: 900_000,
      pickupAt: pickup,
      cancelledAt: new Date('2026-08-14T06:59:00+07:00'),
    });
    assert.equal(freeCancel.type, 'CANCELLED');
    assert.equal(freeCancel.totalRefundAmount, 1_900_000);

    const lateCancel = calculateCancellationSettlement({
      netRent: 1_000_000,
      paidDeposit: 900_000,
      pickupAt: pickup,
      cancelledAt: new Date('2026-08-14T12:00:00+07:00'),
    });
    assert.equal(lateCancel.type, 'LATE_CANCEL');
    assert.equal(lateCancel.retainedRentFee, 500_000);
    assert.equal(lateCancel.totalRefundAmount, 1_400_000);
  });

  it('applies 60-minute grace period and 1.5x late multiplier', () => {
    const due = new Date('2026-08-15T19:00:00+07:00');
    assert.equal(
      calculateLateFee({
        dueAt: due,
        returnedAt: new Date('2026-08-15T19:59:00+07:00'),
        totalHalfDayPrice: 180_000,
      }).lateFee,
      0,
    );
    const late = calculateLateFee({
      dueAt: due,
      returnedAt: new Date('2026-08-15T20:15:00+07:00'),
      totalHalfDayPrice: 180_000,
    });
    assert.equal(late.lateShifts, 1);
    assert.equal(late.lateFee, 270_000);
  });

  it('computes HCMC distance sensibly', () => {
    const km = haversineKm(10.7769, 106.7009, 10.8019, 106.7145);
    assert.ok(km > 2 && km < 5);
  });
});
