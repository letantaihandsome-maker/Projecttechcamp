-- 001_security_and_audit_triggers.sql
-- SEC-DB-06, SEC-DB-10, and Admin Role Guard (Mục 3.6.3)

CREATE OR REPLACE FUNCTION trg_order_before_update() RETURNS trigger AS $$
BEGIN
  IF OLD.status NOT IN ('DRAFT', 'HOLD', 'PENDING_KYC', 'PENDING_SIGN', 'PENDING_PAYMENT') THEN
    IF NEW.total_amount IS DISTINCT FROM OLD.total_amount
       OR NEW.total_rent IS DISTINCT FROM OLD.total_rent
       OR NEW.deposit_total IS DISTINCT FROM OLD.deposit_total
       OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Không được sửa cột tài chính sau khi đơn đã xác nhận';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT EXISTS (
    SELECT 1 FROM order_status_transition t
    WHERE t.from_status = OLD.status AND t.to_status = NEW.status
  ) THEN
    RAISE EXCEPTION 'Chuyển trạng thái % -> % không hợp lệ', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_before_update ON rental_order;
CREATE TRIGGER order_before_update
  BEFORE UPDATE ON rental_order
  FOR EACH ROW EXECUTE FUNCTION trg_order_before_update();

CREATE OR REPLACE FUNCTION trg_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Không được xóa % (chỉ hủy hoặc vô hiệu bằng cập nhật trạng thái)', TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS no_delete_rental_order ON rental_order;
CREATE TRIGGER no_delete_rental_order BEFORE DELETE ON rental_order FOR EACH ROW EXECUTE FUNCTION trg_block_delete();

DROP TRIGGER IF EXISTS no_delete_order_item ON order_item;
CREATE TRIGGER no_delete_order_item BEFORE DELETE ON order_item FOR EACH ROW EXECUTE FUNCTION trg_block_delete();

DROP TRIGGER IF EXISTS no_delete_payment ON payment;
CREATE TRIGGER no_delete_payment BEFORE DELETE ON payment FOR EACH ROW EXECUTE FUNCTION trg_block_delete();

DROP TRIGGER IF EXISTS no_delete_deposit_ledger ON deposit_ledger;
CREATE TRIGGER no_delete_deposit_ledger BEFORE DELETE ON deposit_ledger FOR EACH ROW EXECUTE FUNCTION trg_block_delete();

DROP TRIGGER IF EXISTS no_delete_audit_log ON audit_log;
CREATE TRIGGER no_delete_audit_log BEFORE DELETE OR UPDATE ON audit_log FOR EACH ROW EXECUTE FUNCTION trg_block_delete();

-- Auto-write audit_log on order status or delivery address change
CREATE OR REPLACE FUNCTION trg_order_audit() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.delivery_address IS DISTINCT FROM OLD.delivery_address THEN
    INSERT INTO audit_log(entity, entity_id, action, old_value, new_value, actor_id, at)
    VALUES (
      'ORDER',
      NEW.id,
      'UPDATE',
      jsonb_build_object('status', OLD.status, 'address', OLD.delivery_address),
      jsonb_build_object('status', NEW.status, 'address', NEW.delivery_address),
      NULLIF(current_setting('app.current_user_id', true), '')::bigint,
      now()
    );
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS order_audit ON rental_order;
CREATE TRIGGER order_audit AFTER UPDATE ON rental_order
  FOR EACH ROW EXECUTE FUNCTION trg_order_audit();

-- SEC-DB-10: Temporal history triggers for rental_order and order_item
CREATE OR REPLACE FUNCTION trg_rental_order_history() RETURNS trigger AS $$
DECLARE v_now TIMESTAMPTZ := now();
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE rental_order_history
       SET valid_to = v_now
     WHERE id = OLD.id AND valid_to IS NULL;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    INSERT INTO rental_order_history SELECT NEW.*, LEFT(TG_OP, 1), v_now, NULL;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS rental_order_history_trg ON rental_order;
CREATE TRIGGER rental_order_history_trg
  AFTER INSERT OR UPDATE OR DELETE ON rental_order
  FOR EACH ROW EXECUTE FUNCTION trg_rental_order_history();

CREATE OR REPLACE FUNCTION trg_order_item_history() RETURNS trigger AS $$
DECLARE v_now TIMESTAMPTZ := now();
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE order_item_history
       SET valid_to = v_now
     WHERE id = OLD.id AND valid_to IS NULL;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    INSERT INTO order_item_history SELECT NEW.*, LEFT(TG_OP, 1), v_now, NULL;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS order_item_history_trg ON order_item;
CREATE TRIGGER order_item_history_trg
  AFTER INSERT OR UPDATE OR DELETE ON order_item
  FOR EACH ROW EXECUTE FUNCTION trg_order_item_history();

DROP TRIGGER IF EXISTS no_mutate_order_history ON rental_order_history;
CREATE TRIGGER no_mutate_order_history BEFORE UPDATE OR DELETE ON rental_order_history FOR EACH ROW EXECUTE FUNCTION trg_block_delete();

DROP TRIGGER IF EXISTS no_mutate_item_history ON order_item_history;
CREATE TRIGGER no_mutate_item_history BEFORE UPDATE OR DELETE ON order_item_history FOR EACH ROW EXECUTE FUNCTION trg_block_delete();

-- Admin role & self-modification guard (BR-13 + Mục 3.6.3h)
CREATE OR REPLACE FUNCTION trg_role_guard() RETURNS trigger AS $$
DECLARE
  v_actor BIGINT := NULLIF(current_setting('app.current_user_id', true), '')::bigint;
  v_min_admins BIGINT;
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role OR NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM pg_advisory_xact_lock(1001);
    IF v_actor IS NOT NULL AND v_actor = OLD.id THEN
      RAISE EXCEPTION 'Không được tự đổi vai trò hoặc khóa chính tài khoản đang đăng nhập';
    END IF;
    IF OLD.role = 'ADMIN' AND OLD.status = 'ACTIVE' AND (NEW.role <> 'ADMIN' OR NEW.status <> 'ACTIVE') THEN
      SELECT COALESCE(int_value, 2) INTO v_min_admins FROM app_setting WHERE key = 'min_active_admin';
      IF (SELECT count(*) FROM app_user WHERE role = 'ADMIN' AND status = 'ACTIVE') <= COALESCE(v_min_admins, 2) THEN
        RAISE EXCEPTION 'Số Admin đang hoạt động không đủ để hạ quyền hoặc vô hiệu hóa';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS role_guard ON app_user;
CREATE TRIGGER role_guard BEFORE UPDATE ON app_user
  FOR EACH ROW EXECUTE FUNCTION trg_role_guard();
