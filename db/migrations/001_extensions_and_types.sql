-- 001_extensions_and_types.sql
-- Extensions required by Mục 3.6, 4.1, 4.6.2
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Helper immutable wrapper for accent-insensitive search indexing
CREATE OR REPLACE FUNCTION immutable_unaccent(text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT unaccent('unaccent', $1);
$$;

-- Database roles (Mục 3.6.3i)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_app') THEN
    CREATE ROLE role_app LOGIN PASSWORD 'role_app_dev_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_report') THEN
    CREATE ROLE role_report LOGIN PASSWORD 'role_report_dev_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_cskh') THEN
    CREATE ROLE role_cskh LOGIN PASSWORD 'role_cskh_dev_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_warehouse') THEN
    CREATE ROLE role_warehouse LOGIN PASSWORD 'role_wh_dev_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_audit') THEN
    CREATE ROLE role_audit LOGIN PASSWORD 'role_audit_dev_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

-- System-wide configurable settings
CREATE TABLE IF NOT EXISTS app_setting (
  key TEXT PRIMARY KEY,
  int_value BIGINT,
  numeric_value NUMERIC(14, 4),
  text_value TEXT,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO app_setting (key, int_value, numeric_value, text_value, description) VALUES
  ('min_active_admin', 2, NULL, NULL, 'Ngưỡng số Admin tối thiểu đang hoạt động (BR-13 / SEC-DB)'),
  ('kyc_reverify_threshold', 5000000, NULL, NULL, 'Ngưỡng tổng tiền thuê + cọc yêu cầu xác thực lại khuôn mặt (VND)'),
  ('hold_ttl_minutes', 15, NULL, NULL, 'Thời gian giữ chỗ mặc định (phút)'),
  ('grace_return_minutes', 60, NULL, NULL, 'Ân hạn trả trễ (phút)'),
  ('late_fee_multiplier', NULL, 1.5, NULL, 'Hệ số tính phí trả trễ theo ca'),
  ('points_per_1000_vnd', 1, NULL, NULL, 'Điểm thưởng cho mỗi 1.000đ tiền thuê'),
  ('review_photo_bonus_points', 20, NULL, NULL, 'Điểm thưởng cho đánh giá kèm ảnh được duyệt')
ON CONFLICT (key) DO NOTHING;
