import { BUSINESS_DEFAULTS, ShiftType } from './types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseIsoDateUtc(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid ISO date string: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return Date.UTC(year, month, day);
}

function formatUtcIsoDate(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Converts (date, shift) into a contiguous integer slot index:
 * slot = 2 * daysSinceEpoch + (0 for MORNING, 1 for AFTERNOON).
 */
export function dateShiftToSlot(dateStr: string, shift: ShiftType): number {
  const epochMs = parseIsoDateUtc(BUSINESS_DEFAULTS.EPOCH_DATE);
  const dateMs = parseIsoDateUtc(dateStr);
  const days = Math.round((dateMs - epochMs) / MS_PER_DAY);
  return 2 * days + (shift === 'MORNING' ? 0 : 1);
}

/**
 * Converts an integer slot index back into date, shift, and shift hours.
 */
export function slotToDateShift(slot: number): {
  date: string;
  shift: ShiftType;
  startTime: string;
  endTime: string;
} {
  const epochMs = parseIsoDateUtc(BUSINESS_DEFAULTS.EPOCH_DATE);
  const days = Math.floor(slot / 2);
  const shiftIndex = ((slot % 2) + 2) % 2;
  const shift: ShiftType = shiftIndex === 0 ? 'MORNING' : 'AFTERNOON';
  const date = formatUtcIsoDate(epochMs + days * MS_PER_DAY);
  return {
    date,
    shift,
    startTime: shift === 'MORNING' ? BUSINESS_DEFAULTS.MORNING_START : BUSINESS_DEFAULTS.AFTERNOON_START,
    endTime: shift === 'MORNING' ? BUSINESS_DEFAULTS.MORNING_END : BUSINESS_DEFAULTS.AFTERNOON_END,
  };
}

/**
 * Computes pickup timestamp, expected return timestamp, and exclusive slot bounds
 * for a rental starting at (startDate, startShift) lasting slotCount shifts.
 */
export function getRentalWindow(
  startDate: string,
  startShift: ShiftType,
  slotCount: number,
  bufferSlots = 0,
): {
  startSlot: number;
  endSlotExclusive: number;
  bufferEndSlotExclusive: number;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  pickupAtIso: string;
  returnAtIso: string;
} {
  if (!Number.isInteger(slotCount) || slotCount < 1) {
    throw new Error('slotCount must be a positive integer');
  }
  const startSlot = dateShiftToSlot(startDate, startShift);
  const lastRentSlot = startSlot + slotCount - 1;
  const endSlotExclusive = startSlot + slotCount;
  const bufferEndSlotExclusive = endSlotExclusive + Math.max(0, bufferSlots);

  const pickup = slotToDateShift(startSlot);
  const ret = slotToDateShift(lastRentSlot);

  return {
    startSlot,
    endSlotExclusive,
    bufferEndSlotExclusive,
    pickupDate: pickup.date,
    pickupTime: pickup.startTime,
    returnDate: ret.date,
    returnTime: ret.endTime,
    pickupAtIso: `${pickup.date}T${pickup.startTime}:00+07:00`,
    returnAtIso: `${ret.date}T${ret.endTime}:00+07:00`,
  };
}

export interface ClosedDayRule {
  date: string;
  scope: 'FULL_DAY' | 'MORNING' | 'AFTERNOON';
}

export function isShiftClosed(
  dateStr: string,
  shift: ShiftType,
  closedDays: ClosedDayRule[],
): boolean {
  return closedDays.some(
    (c) => c.date === dateStr && (c.scope === 'FULL_DAY' || c.scope === shift),
  );
}

/**
 * BR-15: Pickup and return milestones must fall on open shifts,
 * while intermediate closed days in a multi-shift rental are billed normally.
 */
export function validateRentalOpenMilestones(
  startDate: string,
  startShift: ShiftType,
  slotCount: number,
  closedDays: ClosedDayRule[],
): { valid: boolean; reason?: string } {
  const startSlot = dateShiftToSlot(startDate, startShift);
  const lastSlot = startSlot + slotCount - 1;
  const pickup = slotToDateShift(startSlot);
  const ret = slotToDateShift(lastSlot);

  if (isShiftClosed(pickup.date, pickup.shift, closedDays)) {
    return { valid: false, reason: `Ca nhận (${pickup.date} ${pickup.shift}) rơi vào ngày đóng cửa` };
  }
  if (isShiftClosed(ret.date, ret.shift, closedDays)) {
    return { valid: false, reason: `Ca trả (${ret.date} ${ret.shift}) rơi vào ngày đóng cửa` };
  }
  return { valid: true };
}
