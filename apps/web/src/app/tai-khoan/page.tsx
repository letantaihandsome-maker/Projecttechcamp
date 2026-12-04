'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Award, LogOut, QrCode } from 'lucide-react';
import { apiFetch, formatVnd } from '@/lib/api';
import { useAppContext } from '@/lib/cart';

export default function AccountPage() {
  const { auth, setAuth } = useAppContext();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('khach@techcamp.vn');
  const [password, setPassword] = useState('Customer@2026!');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('0909123456');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [orders, setOrders] = useState<any[]>([]);
  const [loyalty, setLoyalty] = useState<any>(null);
  const [qrModal, setQrModal] = useState<any>(null);

  const loadAccountData = async (token: string) => {
    try {
      const [ords, loy] = await Promise.all([
        apiFetch<any[]>('/orders/my', { token }),
        apiFetch<any>('/loyalty/me', { token }),
      ]);
      setOrders(ords);
      setLoyalty(loy);
    } catch {
      // ignore if employee account
    }
  };

  useEffect(() => {
    if (auth?.accessToken) loadAccountData(auth.accessToken);
  }, [auth?.accessToken]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      if (mode === 'login') {
        const res = await apiFetch<any>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setAuth({ accessToken: res.accessToken, user: res.user });
      } else {
        const res = await apiFetch<any>('/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName, phone }),
        });
        if (res.devVerifyToken) {
          await apiFetch('/auth/verify-email', {
            method: 'POST',
            body: JSON.stringify({ token: res.devVerifyToken }),
          });
          setMsg('Đăng ký & xác minh email thành công! Bạn có thể đăng nhập ngay.');
          setMode('login');
        } else {
          setMsg(res.message);
        }
      }
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (!auth) {
    return (
      <div className="mx-auto max-w-md px-4 py-12">
        <div className="card-surface p-6 space-y-5">
          <div className="flex rounded-xl bg-slate-100 p-1 text-sm font-semibold">
            <button onClick={() => setMode('login')} className={`flex-1 rounded-lg py-2 ${mode === 'login' ? 'bg-white shadow text-brand-700' : 'text-slate-600'}`}>
              Đăng nhập
            </button>
            <button onClick={() => setMode('register')} className={`flex-1 rounded-lg py-2 ${mode === 'register' ? 'bg-white shadow text-brand-700' : 'text-slate-600'}`}>
              Đăng ký
            </button>
          </div>

          {error && <p className="rounded-xl bg-red-50 p-3 text-xs text-red-700">{error}</p>}
          {msg && <p className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-700">{msg}</p>}

          <form onSubmit={handleAuth} className="space-y-3">
            {mode === 'register' && (
              <>
                <input required placeholder="Họ và tên" value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
                <input required placeholder="Số điện thoại" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </>
            )}
            <input required type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <input required type="password" placeholder="Mật khẩu (tối thiểu 10 ký tự)" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" className="btn-primary w-full">
              {mode === 'login' ? 'Đăng nhập' : 'Đăng ký tài khoản'}
            </button>
          </form>

          <div className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600 space-y-1">
            <p className="font-semibold text-slate-800">Tài khoản Demo (đã seed):</p>
            <p>Khách hàng: <code>khach@techcamp.vn</code> / <code>Customer@2026!</code></p>
            <p>CSKH (PWA): <code>cskh@techcamp.vn</code> / <code>TechCamp@2026!</code></p>
            <p>Admin: <code>admin@techcamp.vn</code> / <code>TechCamp@2026!</code></p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div className="card-surface p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">Xin chào, {auth.user.fullName}</h1>
          <p className="text-xs text-slate-500">{auth.user.email} • Vai trò: {auth.user.role}</p>
        </div>
        <div className="flex items-center gap-3">
          {loyalty && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2 text-xs font-bold text-amber-900 flex items-center gap-1.5">
              <Award className="h-4 w-4 text-amber-600" /> {loyalty.points} điểm thưởng
            </div>
          )}
          <button
            onClick={() => {
              apiFetch('/auth/logout', { method: 'POST' }).catch(() => undefined);
              setAuth(null);
            }}
            className="btn-secondary"
          >
            <LogOut className="h-4 w-4" /> Đăng xuất
          </button>
        </div>
      </div>

      <div className="card-surface p-6">
        <h2 className="text-lg font-bold text-slate-900 mb-4">Đơn thuê của bạn ({orders.length})</h2>
        <div className="space-y-3">
          {orders.map((o) => (
            <div key={o.id} className="rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-brand-700">{o.public_order_code}</span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">{o.status}</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {String(o.start_date).slice(0, 10)} ({o.start_shift}) • {o.slot_count / 2} ngày • Tổng: {formatVnd(o.total_amount)} • Cọc: {formatVnd(o.deposit_total)}
                </p>
              </div>
              <div className="flex gap-2">
                {o.status === 'CONFIRMED' && (
                  <button
                    onClick={async () => {
                      const qr = await apiFetch<any>(`/orders/${o.public_order_code}/pickup-qr`, { token: auth.accessToken });
                      setQrModal(qr);
                    }}
                    className="btn-primary py-1.5 px-3 text-xs"
                  >
                    <QrCode className="h-3.5 w-3.5" /> Mã QR nhận đơn
                  </button>
                )}
                <Link href={`/verify/${o.public_order_code}`} className="btn-secondary py-1.5 px-3 text-xs">Hợp đồng</Link>
              </div>
            </div>
          ))}
        </div>
      </div>

      {qrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setQrModal(null)}>
          <div className="card-surface max-w-sm w-full p-6 text-center space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold">Mã QR nhận đơn {qrModal.publicOrderCode}</h3>
            <img src={qrModal.qrDataUrl} alt="Pickup QR" className="mx-auto h-52 w-52" />
            <p className="text-xs font-mono text-slate-500 break-all">{qrModal.token}</p>
            <p className="text-xs text-slate-600">Cọc thu khi nhận: <strong>{formatVnd(qrModal.payOnReceiveDeposit)}</strong></p>
            <button onClick={() => setQrModal(null)} className="btn-primary w-full">Đóng</button>
          </div>
        </div>
      )}
    </div>
  );
}
