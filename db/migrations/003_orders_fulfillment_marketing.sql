-- 003_orders_fulfillment_marketing.sql
-- Tracking, Marketing, Orders, Allocations, Contracts, Payments, Maintenance, History, Daily ETL

CREATE TABLE IF NOT EXISTS utm_session (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visitor_id TEXT NOT NULL,
  session_token TEXT UNIQUE NOT NULL,
  utm_source TEXT DEFAULT 'direct',
  utm_medium TEXT DEFAULT 'none',
  utm_campaign TEXT,
  utm_content TEXT,
  referrer TEXT,
  landing_url TEXT,
  device_type TEXT DEFAULT 'desktop' CHECK (device_type IN ('mobile', 'desktop', 'tablet')),
  user_agent_hash TEXT,
  ip_hash TEXT,
  province TEXT DEFAULT 'TP.HCM',
  district TEXT,
  is_bot BOOLEAN NOT NULL DEFAULT false,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_utm_session_visitor ON utm_session(visitor_id, last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_utm_session_source ON utm_session(utm_source, utm_medium, first_seen);

CREATE TABLE IF NOT EXISTS referral_link (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  owner_customer_id BIGINT NOT NULL REFERENCES customer(user_id),
  is_active BOOLEAN NOT NULL DEFAULT true,
  click_count INTEGER NOT NULL DEFAULT 0,
  conversion_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS referral_click (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link_id BIGINT NOT NULL REFERENCES referral_link(id),
  session_id BIGINT REFERENCES utm_session(id),
  ip_hash TEXT NOT NULL,
  user_agent_hash TEXT NOT NULL,
  is_valid BOOLEAN NOT NULL DEFAULT true,
  clicked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_referral_click_time ON referral_click(link_id, ip_hash, clicked_at DESC);

CREATE TABLE IF NOT EXISTS combo (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  combo_price BIGINT NOT NULL CHECK (combo_price >= 0),
  discount_percent NUMERIC(5, 2),
  valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_to TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS combo_item (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  combo_id BIGINT NOT NULL REFERENCES combo(id) ON DELETE CASCADE,
  model_id BIGINT NOT NULL REFERENCES product_model(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0)
);

CREATE TABLE IF NOT EXISTS voucher (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('PERCENT', 'FIXED_AMOUNT')),
  value BIGINT NOT NULL CHECK (value > 0),
  max_discount_amount BIGINT,
  min_order_amount BIGINT NOT NULL DEFAULT 0,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_to TIMESTAMPTZ NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 100,
  used INTEGER NOT NULL DEFAULT 0,
  per_customer_limit INTEGER NOT NULL DEFAULT 1,
  allow_with_combo BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS flash_sale (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  model_id BIGINT NOT NULL REFERENCES product_model(id),
  sale_day_price BIGINT NOT NULL CHECK (sale_day_price > 0),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  quota INTEGER NOT NULL CHECK (quota > 0),
  sold INTEGER NOT NULL DEFAULT 0,
  allow_voucher BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rental_order (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_order_code TEXT UNIQUE NOT NULL,
  customer_id BIGINT NOT NULL REFERENCES customer(user_id),
  branch_id BIGINT NOT NULL REFERENCES branch(id) DEFAULT 1,
  start_date DATE NOT NULL,
  start_shift TEXT NOT NULL CHECK (start_shift IN ('MORNING', 'AFTERNOON')),
  slot_count INTEGER NOT NULL CHECK (slot_count >= 1),
  start_slot INTEGER NOT NULL,
  end_slot INTEGER NOT NULL,
  pickup_at TIMESTAMPTZ NOT NULL,
  return_at TIMESTAMPTZ NOT NULL,
  actual_return_at TIMESTAMPTZ,
  fulfillment_pickup TEXT NOT NULL CHECK (fulfillment_pickup IN ('STORE_PICKUP', 'HOME_DELIVERY')),
  fulfillment_return TEXT NOT NULL CHECK (fulfillment_return IN ('STORE_PICKUP', 'HOME_DELIVERY')),
  delivery_address TEXT,
  district TEXT DEFAULT 'Quận 1',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  distance_km NUMERIC(6, 2) DEFAULT 0,
  rental_purpose TEXT DEFAULT 'Du lịch',
  status TEXT NOT NULL CHECK (
    status IN (
      'DRAFT', 'HOLD', 'PENDING_KYC', 'PENDING_SIGN', 'PENDING_PAYMENT',
      'CONFIRMED', 'OUT_FOR_DELIVERY', 'IN_RENTAL', 'OVERDUE', 'RETURNED',
      'DAMAGE_REVIEW', 'COMPLETED', 'DISPUTE', 'CANCELLED', 'LATE_CANCEL', 'NO_SHOW', 'EXPIRED'
    )
  ),
  total_rent BIGINT NOT NULL DEFAULT 0,
  surcharge_total BIGINT NOT NULL DEFAULT 0,
  combo_discount BIGINT NOT NULL DEFAULT 0,
  voucher_id BIGINT REFERENCES voucher(id),
  voucher_discount BIGINT NOT NULL DEFAULT 0,
  delivery_fee BIGINT NOT NULL DEFAULT 0,
  total_amount BIGINT NOT NULL DEFAULT 0,
  deposit_total BIGINT NOT NULL DEFAULT 0,
  online_deposit_ratio NUMERIC(4, 2) NOT NULL DEFAULT 0.30,
  online_deposit BIGINT NOT NULL DEFAULT 0,
  pay_on_receive_deposit BIGINT NOT NULL DEFAULT 0,
  late_fee BIGINT NOT NULL DEFAULT 0,
  compensation_amount BIGINT NOT NULL DEFAULT 0,
  utm_session_id BIGINT REFERENCES utm_session(id),
  referral_link_id BIGINT REFERENCES referral_link(id),
  idempotency_key TEXT UNIQUE,
  refund_bank_name TEXT,
  refund_bank_account TEXT,
  refund_bank_holder TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rental_order_customer ON rental_order(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rental_order_status ON rental_order(status, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rental_order_utm ON rental_order(utm_session_id);

CREATE TABLE IF NOT EXISTS order_item (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES rental_order(id),
  model_id BIGINT NOT NULL REFERENCES product_model(id),
  unit_id BIGINT REFERENCES asset_unit(id),
  price_day_snapshot BIGINT NOT NULL,
  price_half_snapshot BIGINT NOT NULL,
  price_snapshot BIGINT NOT NULL,
  slot_count INTEGER NOT NULL,
  deposit_amount BIGINT NOT NULL,
  combo_id BIGINT REFERENCES combo(id),
  flash_sale_id BIGINT REFERENCES flash_sale(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_item_order ON order_item(order_id);
CREATE INDEX IF NOT EXISTS idx_order_item_unit ON order_item(unit_id);

-- Core exclusion constraint preventing overlapping rentals/holds on any physical Unit (Mục 3.5.2, 4.6.2)
CREATE TABLE IF NOT EXISTS allocation (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unit_id BIGINT NOT NULL REFERENCES asset_unit(id),
  order_item_id BIGINT REFERENCES order_item(id),
  period INT4RANGE NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('HOLD', 'RENT', 'BUFFER', 'MAINT')),
  hold_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT no_overlap EXCLUDE USING gist (unit_id WITH =, period WITH &&)
);

CREATE INDEX IF NOT EXISTS idx_allocation_unit ON allocation(unit_id);
CREATE INDEX IF NOT EXISTS idx_allocation_hold_exp ON allocation(hold_expires_at) WHERE kind = 'HOLD';

CREATE TABLE IF NOT EXISTS kyc_verification (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES rental_order(id),
  customer_id BIGINT NOT NULL REFERENCES customer(user_id),
  kyc_type TEXT NOT NULL CHECK (kyc_type IN ('FULL', 'FAST')),
  face_score NUMERIC(5, 4),
  selfie_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING_REVIEW', 'VERIFIED', 'REJECTED')),
  reviewer_id BIGINT REFERENCES app_user(id),
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS voucher_redemption (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  voucher_id BIGINT NOT NULL REFERENCES voucher(id),
  order_id BIGINT NOT NULL REFERENCES rental_order(id),
  customer_id BIGINT NOT NULL REFERENCES customer(user_id),
  discount_amount BIGINT NOT NULL,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pickup_qr (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT UNIQUE NOT NULL REFERENCES rental_order(id),
  token_hash TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'USED', 'REVOKED')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  scanned_at TIMESTAMPTZ,
  scanned_by BIGINT REFERENCES app_user(id),
  scan_place TEXT CHECK (scan_place IN ('COUNTER', 'DELIVERY'))
);

CREATE TABLE IF NOT EXISTS delivery_config (
  branch_id BIGINT PRIMARY KEY REFERENCES branch(id),
  max_radius_km NUMERIC(5, 2) NOT NULL DEFAULT 10.0,
  rate_per_km BIGINT NOT NULL DEFAULT 12000,
  max_tasks_per_slot INTEGER NOT NULL DEFAULT 6
);

INSERT INTO delivery_config (branch_id, max_radius_km, rate_per_km, max_tasks_per_slot)
VALUES (1, 10.0, 12000, 6)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS delivery_order (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES rental_order(id),
  direction TEXT NOT NULL CHECK (direction IN ('DELIVERY', 'RETURN_PICKUP')),
  address TEXT NOT NULL,
  district TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  distance_km NUMERIC(6, 2) NOT NULL DEFAULT 0,
  fee BIGINT NOT NULL DEFAULT 0,
  scheduled_window TEXT NOT NULL,
  shipper_id BIGINT REFERENCES app_user(id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ASSIGNED', 'IN_TRANSIT', 'COMPLETED', 'FAILED')),
  photos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contract (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT UNIQUE NOT NULL REFERENCES rental_order(id),
  file_url TEXT,
  pdf_hash TEXT,
  otp_hash TEXT,
  otp_expires_at TIMESTAMPTZ,
  otp_attempts INTEGER NOT NULL DEFAULT 0,
  otp_locked_until TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'OTP_SENT', 'SIGNED')),
  signed_at TIMESTAMPTZ,
  signer_ip TEXT,
  signer_device TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS handover_record (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_item_id BIGINT NOT NULL REFERENCES order_item(id),
  kind TEXT NOT NULL CHECK (kind IN ('HANDOVER', 'RETURN')),
  place TEXT NOT NULL CHECK (place IN ('COUNTER', 'DELIVERY')),
  checklist_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT,
  photos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  employee_id BIGINT NOT NULL REFERENCES app_user(id),
  customer_signature TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS damage_report (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_item_id BIGINT NOT NULL REFERENCES order_item(id),
  description TEXT NOT NULL,
  severity SMALLINT NOT NULL CHECK (severity BETWEEN 1 AND 5),
  actual_repair_cost BIGINT DEFAULT 0,
  proposed_amount BIGINT NOT NULL DEFAULT 0,
  approved_amount BIGINT,
  approved_by BIGINT REFERENCES app_user(id),
  approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING', 'APPROVED', 'WAIVED', 'DISPUTED')),
  reason TEXT,
  photos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS maintenance_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unit_id BIGINT NOT NULL REFERENCES asset_unit(id),
  maint_type TEXT NOT NULL CHECK (maint_type IN ('REPAIR', 'CLEANING', 'CALIBRATION')),
  start_date DATE NOT NULL,
  end_date DATE,
  cost BIGINT NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES rental_order(id),
  order_code BIGINT UNIQUE NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ONLINE_CHECKOUT', 'ON_SITE_DEPOSIT', 'EXTRA_FEE', 'REFUND')),
  amount BIGINT NOT NULL CHECK (amount >= 0),
  channel TEXT NOT NULL CHECK (channel IN ('PAYOS', 'CASH', 'COUNTER_QR', 'BANK_TRANSFER')),
  bank_ref TEXT,
  qr_url TEXT,
  checkout_url TEXT,
  expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'EXPIRED', 'REFUNDED')),
  idempotency_key TEXT UNIQUE,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_order ON payment(order_id);

CREATE TABLE IF NOT EXISTS payment_event (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id BIGINT REFERENCES payment(id),
  order_code BIGINT,
  source TEXT NOT NULL CHECK (source IN ('WEBHOOK', 'POLL', 'SIMULATED')),
  payload_json JSONB NOT NULL,
  signature_valid BOOLEAN NOT NULL,
  process_result TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deposit_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES rental_order(id),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('ONLINE_RECEIPT', 'ON_SITE_RECEIPT', 'DEDUCT_LATE', 'DEDUCT_DAMAGE', 'REFUND')),
  amount BIGINT NOT NULL,
  reason TEXT,
  reference_doc TEXT,
  actor_id BIGINT REFERENCES app_user(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS loyalty_account (
  customer_id BIGINT PRIMARY KEY REFERENCES customer(user_id),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS loyalty_transaction (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customer(user_id),
  tx_type TEXT NOT NULL CHECK (tx_type IN ('EARN', 'REDEEM', 'EXPIRE')),
  points INTEGER NOT NULL,
  source_ref TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES rental_order(id),
  model_id BIGINT NOT NULL REFERENCES product_model(id),
  customer_id BIGINT NOT NULL REFERENCES customer(user_id),
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  content TEXT NOT NULL,
  location_tag TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  store_reply TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_photo (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  review_id BIGINT NOT NULL REFERENCES review(id) ON DELETE CASCADE,
  photo_url TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS landing_page (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  meta_description TEXT NOT NULL,
  hero_subtitle TEXT,
  content_md TEXT NOT NULL,
  faq_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  featured_model_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  featured_combo_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_published BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS event_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id BIGINT NOT NULL REFERENCES utm_session(id),
  event_name TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL DEFAULT now(),
  model_id BIGINT REFERENCES product_model(id),
  order_id BIGINT REFERENCES rental_order(id),
  page_url TEXT NOT NULL,
  props JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_event_log_ts ON event_log(ts);
CREATE INDEX IF NOT EXISTS idx_event_log_session ON event_log(session_id, event_name);

CREATE TABLE IF NOT EXISTS email_campaign (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  campaign_type TEXT NOT NULL CHECK (campaign_type IN ('ABANDONED_CART_1', 'ABANDONED_CART_2', 'REVIEW_INVITE', 'WINBACK')),
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  template_body TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS email_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  campaign_id BIGINT REFERENCES email_campaign(id),
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('QUEUED', 'SENT', 'FAILED')),
  opened_at TIMESTAMPTZ,
  clicked_at TIMESTAMPTZ,
  error_message TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS login_attempt (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  success BOOLEAN NOT NULL,
  reason TEXT,
  ts TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_login_attempt_ts ON login_attempt(ts DESC, ip_hash);

CREATE TABLE IF NOT EXISTS alert (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert_type TEXT NOT NULL,
  target_entity TEXT NOT NULL,
  target_id TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity TEXT NOT NULL,
  entity_id BIGINT,
  action TEXT NOT NULL,
  old_value JSONB,
  new_value JSONB,
  actor_id BIGINT,
  ip_address TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Allowed order status transitions for trigger validation (SEC-DB-06)
CREATE TABLE IF NOT EXISTS order_status_transition (
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  PRIMARY KEY (from_status, to_status)
);

INSERT INTO order_status_transition (from_status, to_status) VALUES
  ('DRAFT', 'HOLD'),
  ('DRAFT', 'PENDING_KYC'),
  ('HOLD', 'PENDING_KYC'),
  ('HOLD', 'EXPIRED'),
  ('PENDING_KYC', 'PENDING_SIGN'),
  ('PENDING_KYC', 'CANCELLED'),
  ('PENDING_KYC', 'EXPIRED'),
  ('PENDING_SIGN', 'PENDING_PAYMENT'),
  ('PENDING_SIGN', 'CANCELLED'),
  ('PENDING_SIGN', 'EXPIRED'),
  ('PENDING_PAYMENT', 'CONFIRMED'),
  ('PENDING_PAYMENT', 'CANCELLED'),
  ('PENDING_PAYMENT', 'EXPIRED'),
  ('CONFIRMED', 'OUT_FOR_DELIVERY'),
  ('CONFIRMED', 'IN_RENTAL'),
  ('CONFIRMED', 'CANCELLED'),
  ('CONFIRMED', 'LATE_CANCEL'),
  ('CONFIRMED', 'NO_SHOW'),
  ('OUT_FOR_DELIVERY', 'IN_RENTAL'),
  ('OUT_FOR_DELIVERY', 'CANCELLED'),
  ('IN_RENTAL', 'OVERDUE'),
  ('IN_RENTAL', 'RETURNED'),
  ('OVERDUE', 'RETURNED'),
  ('RETURNED', 'DAMAGE_REVIEW'),
  ('RETURNED', 'COMPLETED'),
  ('DAMAGE_REVIEW', 'COMPLETED'),
  ('DAMAGE_REVIEW', 'DISPUTE'),
  ('DISPUTE', 'COMPLETED')
ON CONFLICT DO NOTHING;

-- Temporal history tables (SEC-DB-10)
CREATE TABLE IF NOT EXISTS rental_order_history (
  LIKE rental_order,
  op CHAR(1) NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_to TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_rental_order_history_id_valid ON rental_order_history(id, valid_from, valid_to);

CREATE TABLE IF NOT EXISTS order_item_history (
  LIKE order_item,
  op CHAR(1) NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_to TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_order_item_history_id_valid ON order_item_history(id, valid_from, valid_to);

-- Daily aggregated ETL tables for fast Dashboard queries (Mục 3.6.2, 6.7)
CREATE TABLE IF NOT EXISTS daily_revenue (
  day DATE NOT NULL,
  branch_id BIGINT NOT NULL DEFAULT 1,
  orders_count INTEGER NOT NULL DEFAULT 0,
  confirmed_orders INTEGER NOT NULL DEFAULT 0,
  cancelled_orders INTEGER NOT NULL DEFAULT 0,
  total_rent BIGINT NOT NULL DEFAULT 0,
  delivery_fee BIGINT NOT NULL DEFAULT 0,
  late_fee BIGINT NOT NULL DEFAULT 0,
  compensation_amount BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, branch_id)
);

CREATE TABLE IF NOT EXISTS daily_unit_usage (
  day DATE NOT NULL,
  model_id BIGINT NOT NULL,
  branch_id BIGINT NOT NULL DEFAULT 1,
  rented_slots INTEGER NOT NULL DEFAULT 0,
  available_slots INTEGER NOT NULL DEFAULT 0,
  rent_revenue BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, model_id, branch_id)
);

CREATE TABLE IF NOT EXISTS daily_channel_funnel (
  day DATE NOT NULL,
  utm_source TEXT NOT NULL,
  utm_medium TEXT NOT NULL,
  sessions_count INTEGER NOT NULL DEFAULT 0,
  product_views INTEGER NOT NULL DEFAULT 0,
  add_to_carts INTEGER NOT NULL DEFAULT 0,
  begin_checkouts INTEGER NOT NULL DEFAULT 0,
  purchases INTEGER NOT NULL DEFAULT 0,
  revenue BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, utm_source, utm_medium)
);

CREATE TABLE IF NOT EXISTS daily_security (
  day DATE PRIMARY KEY,
  payment_total INTEGER NOT NULL DEFAULT 0,
  payment_failed INTEGER NOT NULL DEFAULT 0,
  invalid_signatures INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  suspicious_login_ips INTEGER NOT NULL DEFAULT 0,
  cancelled_orders INTEGER NOT NULL DEFAULT 0,
  referral_clicks_total INTEGER NOT NULL DEFAULT 0,
  referral_clicks_invalid INTEGER NOT NULL DEFAULT 0,
  invalid_qr_scans INTEGER NOT NULL DEFAULT 0
);
