'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, FileText, QrCode, ShieldCheck, Wallet } from 'lucide-react';
import { apiFetch, formatVnd } from '@/lib/api';
import { useAppContext } from '@/lib/cart';

export default function CheckoutPage() {
  const { cart, auth, startHoldTimer, clearCart } = useAppContext();

  const [step, setStep] = useState<'CREATE' | 'KYC' | 'SIGN' | 'PAY' | 'DONE'>('CREATE');
  const [order, setOrder] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Refund bank info
  const [bankName, setBankName] = useState('Vietcombank');
  const [bankAccount, setBankAccount] = useState('0071001234567');
  const [bankHolder, setBankHolder] = useState(auth?.user.fullName || 'NGUYEN VAN KHACH');

  // eKYC fields
  const [idNumber, setIdNumber] = useState('079098001234');
  const [selfieUrl, setSelfieUrl] = useState('https://sandbox-kyc.local/selfie-ok.jpg');

  // Contract OTP fields
  const [devOtpHint, setDevOtpHint] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [contractVerify, setContractVerify] = useState<any>(null);

  // PayOS Checkout
  const [paymentData, setPaymentData] = useState<any>(null);
  const [pickupQr, setPickupQr] = useState<any>(null);

  if (!auth) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold">Vui lòng đăng nhập để đặt thuê</h1>
        <p className="text-sm text-slate-600">Tài khoản cần đăng nhập và xác minh email trước khi giữ chỗ thiết bị.</p>
        <Link href="/tai-khoan" className="btn-primary">Đăng nhập / Đăng ký</Link>
      </div>
    );
  }

  const handleCreateOrder = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<any>('/orders', {
        method: 'POST',
        token: auth.accessToken,
        body: JSON.stringify({
          items: cart.items.map((i) => ({ modelId: i.modelId, qty: i.qty })),
          startDate: cart.startDate,
          startShift: cart.startShift,
          slotCount: cart.slotCount,
          depositOnlineRatio: cart.depositOnlineRatio,
          fulfillmentPickup: cart.fulfillmentPickup,
          fulfillmentReturn: cart.fulfillmentReturn,
          deliveryAddress: cart.deliveryAddress || undefined,
          district: cart.district,
          voucherCode: cart.voucherCode || undefined,
          refundBankName: bankName,
          refundBankAccount: bankAccount,
          refundBankHolder: bankHolder,
        }),
      });
      setOrder(res);
      startHoldTimer((res.holdExpiresMinutes || 15) * 60);
      setStep(res.status === 'PENDING_KYC' ? 'KYC' : 'SIGN');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleKyc = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<any>('/kyc/verify', {
        method: 'POST',
        token: auth.accessToken,
        body: JSON.stringify({
          orderCode: order.public_order_code,
          idNumber,
          ocrFullName: auth.user.fullName,
          frontImageUrl: 'https://sandbox-kyc.local/cccd-front.jpg',
          backImageUrl: 'https://sandbox-kyc.local/cccd-back.jpg',
          selfieUrl,
        }),
      });
      if (res.status === 'VERIFIED') {
        setStep('SIGN');
      } else {
        setError(`Trạng thái eKYC: ${res.status} (điểm khớp: ${res.faceScore}). Vui lòng kiểm tra hoặc chờ CSKH duyệt.`);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<any>(`/orders/${order.public_order_code}/contract/send-otp`, {
        method: 'POST',
        token: auth.accessToken,
      });
      setDevOtpHint(res.devOtp || 'Đã gửi qua Email/Mailhog');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSign = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<any>(`/orders/${order.public_order_code}/contract/sign`, {
        method: 'POST',
        token: auth.accessToken,
        body: JSON.stringify({ otp: otpInput }),
      });
      setContractVerify(res);
      const payRes = await apiFetch<any>('/payments/checkout', {
        method: 'POST',
        token: auth.accessToken,
        body: JSON.stringify({
          publicOrderCode: order.public_order_code,
          depositOnlineRatio: cart.depositOnlineRatio,
        }),
      });
      setPaymentData(payRes);
      setStep('PAY');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSimulatePayosWebhook = async () => {
    setError('');
    setLoading(true);
    try {
      await apiFetch('/payments/sandbox-simulate-paid', {
        method: 'POST',
        token: auth.accessToken,
        body: JSON.stringify({ orderCode: paymentData.orderCode }),
      });
      const qr = await apiFetch<any>(`/orders/${order.public_order_code}/pickup-qr`, {
        token: auth.accessToken,
      });
      setPickupQr(qr);
      clearCart();
      setStep('DONE');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 space-y-6">
      <h1 className="text-2xl font-extrabold text-slate-900">Quy trình Checkout &amp; Ký hợp đồng điện tử</h1>

      {/* Progress steps */}
      <div className="grid grid-cols-4 gap-2 text-center text-xs font-semibold">
        {[
          ['CREATE', '1. Giữ chỗ'],
          ['KYC', '2. eKYC'],
          ['SIGN', '3. Ký OTP'],
          ['PAY', '4. PayOS QR'],
        ].map(([k, label]) => (
          <div key={k} className={`rounded-xl py-2 ${step === k || step === 'DONE' ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600'}`}>
            {label}
          </div>
        ))}
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {step === 'CREATE' && (
        <div className="card-surface p-6 space-y-4">
          <h2 className="text-lg font-bold">Xác nhận thông tin hoàn cọc &amp; Giữ chỗ 15 phút</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Ngân hàng nhận hoàn cọc</label>
              <input value={bankName} onChange={(e) => setBankName(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Số tài khoản</label>
              <input value={bankAccount} onChange={(e) => setBankAccount(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Chủ tài khoản</label>
              <input value={bankHolder} onChange={(e) => setBankHolder(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>
          <button disabled={loading || !cart.items.length} onClick={handleCreateOrder} className="btn-primary w-full">
            {loading ? 'Đang giữ chỗ thiết bị...' : 'Tạo đơn & Khóa lịch Unit (15 phút)'}
          </button>
        </div>
      )}

      {step === 'KYC' && order && (
        <div className="card-surface p-6 space-y-4">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-brand-600" /> Xác thực danh tính eKYC Sandbox
          </h2>
          <p className="text-xs text-slate-600">
            Mã đơn: <strong>{order.public_order_code}</strong>. {order.needFaceReverify ? 'Đơn từ 5.000.000đ trở lên yêu cầu xác thực lại khuôn mặt.' : 'Xác minh CCCD & chân dung một lần cho tài khoản.'}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Số CCCD (mã hóa AES-256-GCM)</label>
              <input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Ảnh chân dung Liveness (URL sandbox)</label>
              <input value={selfieUrl} onChange={(e) => setSelfieUrl(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>
          <button disabled={loading} onClick={handleKyc} className="btn-primary w-full">
            {loading ? 'Đang đối chiếu...' : 'Xác thực eKYC ngay'}
          </button>
        </div>
      )}

      {step === 'SIGN' && order && (
        <div className="card-surface p-6 space-y-4">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <FileText className="h-5 w-5 text-brand-600" /> Ký hợp đồng điện tử bằng OTP Email
          </h2>
          <p className="text-xs text-slate-600">
            Đơn <strong>{order.public_order_code}</strong> • Tiền thuê + phí giao: {formatVnd(order.total_amount)} • Tổng cọc: {formatVnd(order.deposit_total)}
          </p>
          <div className="flex gap-3">
            <button type="button" disabled={loading} onClick={handleSendOtp} className="btn-secondary">
              Gửi OTP về Email
            </button>
            {devOtpHint && <span className="self-center text-xs font-mono text-emerald-700">Sandbox OTP: {devOtpHint}</span>}
          </div>
          <div className="flex gap-3">
            <input
              value={otpInput}
              onChange={(e) => setOtpInput(e.target.value)}
              placeholder="Nhập mã OTP 6 chữ số"
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <button disabled={loading || !otpInput} onClick={handleSign} className="btn-primary">
              Ký hợp đồng
            </button>
          </div>
        </div>
      )}

      {step === 'PAY' && paymentData && (
        <div className="card-surface p-6 space-y-4 text-center">
          <h2 className="text-lg font-bold flex items-center justify-center gap-2">
            <Wallet className="h-5 w-5 text-brand-600" /> Thanh toán PayOS / VietQR Sandbox
          </h2>
          {contractVerify && (
            <p className="text-xs text-emerald-700">
              Hợp đồng đã ký (Mã xác thực: <code>{contractVerify.verifyCode}</code>)
            </p>
          )}
          <img src={paymentData.qrDataUrl} alt="PayOS QR" className="mx-auto h-56 w-56 rounded-xl border p-2" />
          <p className="text-sm font-bold text-slate-900">
            Số tiền thanh toán online: {formatVnd(paymentData.amount)}
          </p>
          <p className="text-xs text-slate-500">
            Phần cọc còn lại thu khi nhận: {formatVnd(paymentData.payOnReceiveDeposit)}
          </p>
          <button disabled={loading} onClick={handleSimulatePayosWebhook} className="btn-primary w-full">
            {loading ? 'Đang xử lý webhook HMAC...' : 'Mô phỏng thanh toán PayOS thành công (Webhook Sandbox)'}
          </button>
        </div>
      )}

      {step === 'DONE' && pickupQr && (
        <div className="card-surface p-8 text-center space-y-4 border-emerald-300 bg-emerald-50/40">
          <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
          <h2 className="text-2xl font-extrabold text-slate-900">Đặt thuê thành công (CONFIRMED)</h2>
          <p className="text-sm text-slate-600">
            Mã đơn: <strong>{pickupQr.publicOrderCode}</strong>. Xuất trình mã QR dưới đây cho CSKH tại quầy hoặc Shipper khi nhận thiết bị.
          </p>
          <img src={pickupQr.qrDataUrl} alt="Pickup QR" className="mx-auto h-56 w-56 rounded-2xl bg-white p-3 shadow" />
          <p className="text-xs font-mono text-slate-500 break-all">Token nhận đơn: {pickupQr.token}</p>
          <div className="flex justify-center gap-3 pt-2">
            <Link href="/tai-khoan" className="btn-primary"><QrCode className="h-4 w-4" /> Quản lý đơn của tôi</Link>
            <Link href={`/verify/${pickupQr.publicOrderCode}`} className="btn-secondary">Kiểm tra hợp đồng PDF</Link>
          </div>
        </div>
      )}
    </div>
  );
}
