-- 001_transactional_procedures.sql
-- SEC-DB-08: Parameterized PL/pgSQL stored procedures for financial and inventory transactions

CREATE OR REPLACE FUNCTION sp_confirm_payment(
  p_order_code BIGINT,
  p_amount BIGINT,
  p_ref TEXT
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pay payment%ROWTYPE;
BEGIN
  SELECT * INTO v_pay FROM payment WHERE order_code = p_order_code FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment not found';
  END IF;
  IF v_pay.amount <> p_amount THEN
    RAISE EXCEPTION 'amount mismatch';
  END IF;
  IF v_pay.status = 'PAID' THEN
    RETURN; -- idempotent
  END IF;

  UPDATE payment
     SET status = 'PAID', bank_ref = p_ref, paid_at = now(), updated_at = now()
   WHERE id = v_pay.id;

  UPDATE rental_order
     SET status = 'CONFIRMED', updated_at = now()
   WHERE id = v_pay.order_id AND status = 'PENDING_PAYMENT';

  UPDATE allocation
     SET kind = 'RENT', hold_expires_at = NULL
   WHERE kind = 'HOLD'
     AND order_item_id IN (SELECT id FROM order_item WHERE order_id = v_pay.order_id);

  INSERT INTO deposit_ledger(order_id, entry_type, amount, reason, reference_doc)
  VALUES (v_pay.order_id, 'ONLINE_RECEIPT', v_pay.amount, 'Thanh toán online PayOS thành công', p_ref);
END $$;

CREATE OR REPLACE FUNCTION sp_apply_voucher(
  p_voucher_code TEXT,
  p_order_id BIGINT,
  p_customer_id BIGINT,
  p_discount_amount BIGINT
) RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_voucher voucher%ROWTYPE;
  v_used_by_cust INTEGER;
BEGIN
  SELECT * INTO v_voucher FROM voucher WHERE code = p_voucher_code FOR UPDATE;
  IF NOT FOUND OR NOT v_voucher.is_active OR now() < v_voucher.valid_from OR now() > v_voucher.valid_to THEN
    RAISE EXCEPTION 'Voucher không hợp lệ hoặc đã hết hạn';
  END IF;

  SELECT count(*) INTO v_used_by_cust
    FROM voucher_redemption
   WHERE voucher_id = v_voucher.id AND customer_id = p_customer_id;

  IF v_used_by_cust >= v_voucher.per_customer_limit THEN
    RAISE EXCEPTION 'Bạn đã sử dụng tối đa số lượt của voucher này';
  END IF;

  UPDATE voucher
     SET used = used + 1
   WHERE id = v_voucher.id AND used < max_uses;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Voucher đã hết lượt sử dụng';
  END IF;

  INSERT INTO voucher_redemption(voucher_id, order_id, customer_id, discount_amount)
  VALUES (v_voucher.id, p_order_id, p_customer_id, p_discount_amount);

  RETURN v_voucher.id;
END $$;

CREATE OR REPLACE FUNCTION sp_refund_deposit(
  p_order_id BIGINT,
  p_refund_amount BIGINT,
  p_actor_id BIGINT,
  p_reason TEXT,
  p_reference_doc TEXT
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order rental_order%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM rental_order WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF p_refund_amount > 0 THEN
    INSERT INTO deposit_ledger(order_id, entry_type, amount, reason, reference_doc, actor_id)
    VALUES (p_order_id, 'REFUND', p_refund_amount, p_reason, p_reference_doc, p_actor_id);
  END IF;

  IF v_order.status IN ('RETURNED', 'DAMAGE_REVIEW', 'DISPUTE') THEN
    UPDATE rental_order SET status = 'COMPLETED', updated_at = now() WHERE id = p_order_id;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sp_release_expired_holds() RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  WITH expired_items AS (
    DELETE FROM allocation
     WHERE kind = 'HOLD' AND hold_expires_at IS NOT NULL AND hold_expires_at < now()
     RETURNING order_item_id
  ),
  affected_orders AS (
    SELECT DISTINCT oi.order_id
      FROM expired_items ei
      JOIN order_item oi ON oi.id = ei.order_item_id
  )
  UPDATE rental_order ro
     SET status = 'EXPIRED', updated_at = now()
    FROM affected_orders ao
   WHERE ro.id = ao.order_id
     AND ro.status IN ('HOLD', 'PENDING_KYC', 'PENDING_SIGN', 'PENDING_PAYMENT');

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION sp_confirm_payment(BIGINT, BIGINT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION sp_apply_voucher(TEXT, BIGINT, BIGINT, BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION sp_refund_deposit(BIGINT, BIGINT, BIGINT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION sp_release_expired_holds() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION sp_confirm_payment(BIGINT, BIGINT, TEXT) TO role_app;
GRANT EXECUTE ON FUNCTION sp_apply_voucher(TEXT, BIGINT, BIGINT, BIGINT) TO role_app;
GRANT EXECUTE ON FUNCTION sp_refund_deposit(BIGINT, BIGINT, BIGINT, TEXT, TEXT) TO role_app;
GRANT EXECUTE ON FUNCTION sp_release_expired_holds() TO role_app;
