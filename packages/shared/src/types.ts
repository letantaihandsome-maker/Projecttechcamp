export type UserRole = 'CUSTOMER' | 'ADMIN' | 'OWNER' | 'CSKH' | 'SHIPPER';

export type Permission =
  | 'MANAGE_USERS'
  | 'MANAGE_CATALOG'
  | 'MANAGE_POLICY'
  | 'REVIEW_KYC'
  | 'HANDLE_ORDERS'
  | 'HANDOVER_AND_RETURN'
  | 'MODERATE_REVIEW'
  | 'APPROVE_COMPENSATION'
  | 'APPROVE_REFUND'
  | 'VIEW_DASHBOARD';

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  CUSTOMER: [],
  SHIPPER: ['HANDOVER_AND_RETURN'],
  CSKH: ['REVIEW_KYC', 'HANDLE_ORDERS', 'HANDOVER_AND_RETURN', 'MODERATE_REVIEW'],
  OWNER: [
    'APPROVE_COMPENSATION',
    'APPROVE_REFUND',
    'VIEW_DASHBOARD',
    'MANAGE_CATALOG',
    'MANAGE_POLICY',
    'REVIEW_KYC',
  ],
  ADMIN: [
    'MANAGE_USERS',
    'MANAGE_CATALOG',
    'MANAGE_POLICY',
    'MODERATE_REVIEW',
    'VIEW_DASHBOARD',
  ],
};

export type ShiftType = 'MORNING' | 'AFTERNOON';

export type OrderStatus =
  | 'DRAFT'
  | 'HOLD'
  | 'PENDING_KYC'
  | 'PENDING_SIGN'
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'OUT_FOR_DELIVERY'
  | 'IN_RENTAL'
  | 'OVERDUE'
  | 'RETURNED'
  | 'DAMAGE_REVIEW'
  | 'COMPLETED'
  | 'DISPUTE'
  | 'CANCELLED'
  | 'LATE_CANCEL'
  | 'NO_SHOW'
  | 'EXPIRED';

export type UnitStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'OUT_FOR_DELIVERY'
  | 'RENTED'
  | 'INSPECTION'
  | 'MAINTENANCE'
  | 'RETIRED'
  | 'LOST';

export type FulfillmentType = 'STORE_PICKUP' | 'HOME_DELIVERY';

export type KycStatus = 'UNVERIFIED' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REFUNDED';

export type TrackingEventName =
  | 'page_view'
  | 'search'
  | 'product_view'
  | 'add_to_cart'
  | 'begin_checkout'
  | 'purchase';

export const BUSINESS_DEFAULTS = {
  EPOCH_DATE: '2026-01-01',
  MORNING_START: '07:00',
  MORNING_END: '12:00',
  AFTERNOON_START: '12:00',
  AFTERNOON_END: '19:00',
  HALF_DAY_RATIO: 0.6,
  MIN_DEPOSIT_ONLINE_RATIO: 0.3,
  MAX_DEPOSIT_ONLINE_RATIO: 1.0,
  KYC_REVERIFY_THRESHOLD: 5_000_000,
  HOLD_TTL_MINUTES: 15,
  GRACE_RETURN_MINUTES: 60,
  LATE_FEE_MULTIPLIER: 1.5,
  CANCEL_FREE_BEFORE_HOURS: 24,
  LATE_CANCEL_FEE_RATIO: 0.5,
  MAX_DELIVERY_RADIUS_KM: 10,
  DELIVERY_RATE_PER_KM: 12_000,
  MIN_ACTIVE_ADMIN: 2,
  POINTS_PER_1000_VND: 1,
  REVIEW_PHOTO_BONUS_POINTS: 20,
  STORE_LAT: 10.7769,
  STORE_LNG: 106.7009,
  ATTRIBUTION_WINDOW_DAYS: 30,
  ALLOWED_UTM_MEDIA: [
    'organic',
    'paid_social',
    'social',
    'referral',
    'email',
    'cpc',
    'affiliate',
    'none',
  ],
} as const;
