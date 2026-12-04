-- 001_rls_policies.sql
-- SEC-DB-09: Row-Level Security using transaction-local session config

ALTER TABLE rental_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_item ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS order_isolation ON rental_order;
CREATE POLICY order_isolation ON rental_order
  FOR ALL TO role_app
  USING (
    (current_setting('app.current_role', true) = 'CUSTOMER'
      AND customer_id = NULLIF(current_setting('app.current_user_id', true), '')::bigint)
    OR (current_setting('app.current_role', true) IN ('CSKH', 'SHIPPER', 'OWNER', 'ADMIN')
      AND branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::bigint)
    OR current_setting('app.current_role', true) = 'SYSTEM'
  )
  WITH CHECK (
    (current_setting('app.current_role', true) = 'CUSTOMER'
      AND customer_id = NULLIF(current_setting('app.current_user_id', true), '')::bigint)
    OR current_setting('app.current_role', true) IN ('CSKH', 'SHIPPER', 'OWNER', 'ADMIN', 'SYSTEM')
  );

DROP POLICY IF EXISTS order_item_isolation ON order_item;
CREATE POLICY order_item_isolation ON order_item
  FOR ALL TO role_app
  USING (
    EXISTS (
      SELECT 1 FROM rental_order o WHERE o.id = order_item.order_id
    )
  );

-- Prevent TRUNCATE bypass on trigger-protected tables
REVOKE TRUNCATE ON rental_order, order_item, payment, deposit_ledger, audit_log, rental_order_history, order_item_history FROM PUBLIC, role_app, role_report, role_cskh, role_warehouse, role_audit;
