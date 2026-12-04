-- 002_core_tables.sql
-- Branch, Shifts, Closed Days, Users, RBAC, KYC, Catalog, Pricing, Units

CREATE TABLE IF NOT EXISTS branch (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  district TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO branch (code, name, address, district, lat, lng)
VALUES ('HCM-Q1', 'Chi nhánh Quận 1 - TP.HCM', '123 Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP.HCM', 'Quận 1', 10.7769, 106.7009)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS shift_config (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id BIGINT NOT NULL REFERENCES branch(id),
  shift_code TEXT NOT NULL CHECK (shift_code IN ('MORNING', 'AFTERNOON')),
  shift_name TEXT NOT NULL,
  sort_order SMALLINT NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  UNIQUE (branch_id, shift_code)
);

INSERT INTO shift_config (branch_id, shift_code, shift_name, sort_order, start_time, end_time)
SELECT id, 'MORNING', 'Ca sáng', 0, '07:00', '12:00' FROM branch WHERE code = 'HCM-Q1'
ON CONFLICT DO NOTHING;
INSERT INTO shift_config (branch_id, shift_code, shift_name, sort_order, start_time, end_time)
SELECT id, 'AFTERNOON', 'Ca chiều', 1, '12:00', '19:00' FROM branch WHERE code = 'HCM-Q1'
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS closed_day (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id BIGINT NOT NULL REFERENCES branch(id),
  closed_date DATE NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('FULL_DAY', 'MORNING', 'AFTERNOON')),
  reason TEXT NOT NULL,
  declared_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (branch_id, closed_date, scope)
);

CREATE TABLE IF NOT EXISTS app_user (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(12), 'hex'),
  user_type TEXT NOT NULL CHECK (user_type IN ('CUSTOMER', 'EMPLOYEE')),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT false,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('CUSTOMER', 'ADMIN', 'OWNER', 'CSKH', 'SHIPPER')),
  branch_id BIGINT NOT NULL REFERENCES branch(id) DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'LOCKED', 'DISABLED')),
  failed_login INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_token (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('VERIFY_EMAIL', 'RESET_PASSWORD')),
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS refresh_token (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customer (
  user_id BIGINT PRIMARY KEY REFERENCES app_user(id),
  dob DATE,
  district TEXT,
  customer_segment TEXT DEFAULT 'NEW',
  blacklist_flag BOOLEAN NOT NULL DEFAULT false,
  completed_orders INTEGER NOT NULL DEFAULT 0,
  refund_bank_name TEXT,
  refund_bank_account TEXT,
  refund_bank_holder TEXT,
  kyc_status TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (kyc_status IN ('UNVERIFIED', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS employee (
  user_id BIGINT PRIMARY KEY REFERENCES app_user(id),
  employee_code TEXT UNIQUE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS role_assignment (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id BIGINT NOT NULL REFERENCES app_user(id),
  role_name TEXT NOT NULL CHECK (role_name IN ('ADMIN', 'OWNER', 'CSKH', 'SHIPPER')),
  assigned_by BIGINT NOT NULL REFERENCES app_user(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kyc_record (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT UNIQUE NOT NULL REFERENCES customer(user_id),
  id_number_enc TEXT NOT NULL,
  id_number_masked TEXT NOT NULL,
  ocr_full_name TEXT,
  ocr_dob TEXT,
  front_image_url TEXT NOT NULL,
  back_image_url TEXT NOT NULL,
  selfie_url TEXT NOT NULL,
  face_score NUMERIC(5, 4),
  provider_ref TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING_REVIEW', 'VERIFIED', 'REJECTED')),
  retention_until TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '365 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS category (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  parent_id BIGINT REFERENCES category(id),
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS product_model (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id BIGINT NOT NULL REFERENCES category(id),
  sku TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  slug TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL,
  specs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  accessories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  asset_value BIGINT NOT NULL CHECK (asset_value >= 0),
  deposit_amount BIGINT NOT NULL CHECK (deposit_amount >= 0),
  buffer_slots SMALLINT NOT NULL DEFAULT 1 CHECK (buffer_slots >= 0),
  min_slots SMALLINT NOT NULL DEFAULT 2 CHECK (min_slots >= 1),
  image_url TEXT NOT NULL,
  gallery_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  seo_title TEXT,
  seo_description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  search_vector TEXT GENERATED ALWAYS AS (immutable_unaccent(lower(name || ' ' || brand || ' ' || description))) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_product_model_search_trgm ON product_model USING gin (search_vector gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_product_model_category ON product_model(category_id);

CREATE TABLE IF NOT EXISTS price_rule (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model_id BIGINT NOT NULL REFERENCES product_model(id),
  price_day BIGINT NOT NULL CHECK (price_day > 0),
  price_half_day BIGINT NOT NULL CHECK (price_half_day > 0),
  price_week BIGINT NOT NULL CHECK (price_week > 0),
  price_long_term BIGINT,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  late_multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.5,
  grace_minutes INTEGER NOT NULL DEFAULT 60,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_price_rule_model_eff ON price_rule(model_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS season_surcharge (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  percent NUMERIC(5, 2) NOT NULL CHECK (percent >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS repair_price_list (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model_id BIGINT REFERENCES product_model(id),
  category_id BIGINT REFERENCES category(id),
  item_name TEXT NOT NULL,
  ref_price BIGINT NOT NULL CHECK (ref_price >= 0),
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS asset_unit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model_id BIGINT NOT NULL REFERENCES product_model(id),
  branch_id BIGINT NOT NULL REFERENCES branch(id) DEFAULT 1,
  serial TEXT UNIQUE NOT NULL,
  barcode TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (
    status IN ('AVAILABLE', 'RESERVED', 'OUT_FOR_DELIVERY', 'RENTED', 'INSPECTION', 'MAINTENANCE', 'RETIRED', 'LOST')
  ),
  purchase_date DATE NOT NULL,
  purchase_cost BIGINT NOT NULL CHECK (purchase_cost >= 0),
  condition_note TEXT DEFAULT 'Tốt',
  rent_count INTEGER NOT NULL DEFAULT 0,
  last_maintenance_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_asset_unit_model_branch ON asset_unit(model_id, branch_id, status);
