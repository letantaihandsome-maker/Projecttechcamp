-- 001_masked_and_analytics_views.sql
-- SEC-DB-07: Security barrier views & PII masking for CSKH, Warehouse, and Reporting roles

CREATE OR REPLACE VIEW vw_orders_cskh_masked WITH (security_barrier) AS
SELECT
  o.id,
  o.public_order_code,
  o.status,
  o.start_date,
  o.start_shift,
  o.slot_count,
  o.pickup_at,
  o.return_at,
  o.district,
  o.total_amount,
  o.deposit_total,
  o.pay_on_receive_deposit,
  u.full_name AS customer_name,
  left(u.phone, 3) || '****' || right(u.phone, 3) AS phone_masked,
  regexp_replace(u.email, '(^.).*(@.*$)', '\1***\2') AS email_masked
FROM rental_order o
JOIN app_user u ON u.id = o.customer_id;

CREATE OR REPLACE VIEW vw_orders_warehouse WITH (security_barrier) AS
SELECT
  id,
  public_order_code,
  status,
  branch_id,
  start_date,
  start_shift,
  slot_count,
  pickup_at,
  return_at,
  fulfillment_pickup,
  fulfillment_return,
  district
FROM rental_order
WHERE status IN ('CONFIRMED', 'OUT_FOR_DELIVERY', 'IN_RENTAL', 'OVERDUE', 'RETURNED')
WITH CHECK OPTION;

CREATE OR REPLACE VIEW vw_sales_analytics AS
SELECT
  o.id AS order_id,
  o.public_order_code,
  o.branch_id,
  o.start_date,
  o.status,
  o.district,
  o.rental_purpose,
  o.fulfillment_pickup,
  o.total_rent,
  o.delivery_fee,
  o.late_fee,
  o.compensation_amount,
  o.total_amount,
  o.created_at,
  COALESCE(s.utm_source, 'direct') AS utm_source,
  COALESCE(s.utm_medium, 'none') AS utm_medium,
  s.utm_campaign,
  c.customer_segment
FROM rental_order o
LEFT JOIN utm_session s ON s.id = o.utm_session_id
LEFT JOIN customer c ON c.user_id = o.customer_id;

CREATE OR REPLACE VIEW v_attribution AS
SELECT
  COALESCE(s.utm_source, 'direct') AS utm_source,
  COALESCE(s.utm_medium, 'none') AS utm_medium,
  COALESCE(s.utm_campaign, '(none)') AS utm_campaign,
  COUNT(o.id) AS orders_count,
  SUM(o.total_rent) AS rent_revenue,
  SUM(o.total_amount) AS gross_revenue
FROM rental_order o
LEFT JOIN utm_session s ON s.id = o.utm_session_id
WHERE o.status NOT IN ('DRAFT', 'HOLD', 'EXPIRED', 'PENDING_PAYMENT', 'PENDING_KYC', 'PENDING_SIGN')
GROUP BY 1, 2, 3;

-- Enforce least-privilege separation (Mục 3.6.3b & SEC-16)
REVOKE ALL ON rental_order, order_item, payment, deposit_ledger, app_user, kyc_record FROM role_report, role_cskh, role_warehouse;
GRANT SELECT ON vw_orders_cskh_masked TO role_cskh;
GRANT SELECT ON vw_orders_warehouse TO role_warehouse;
GRANT SELECT ON vw_sales_analytics, v_attribution, daily_revenue, daily_unit_usage, daily_channel_funnel, daily_security TO role_report;
GRANT SELECT ON rental_order_history, order_item_history, audit_log TO role_audit;
