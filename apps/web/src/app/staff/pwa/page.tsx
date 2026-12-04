'use client';

import React, { useState } from 'react';
import { Camera, CheckCircle2, PackageCheck, QrCode, RotateCcw } from 'lucide-react';
import { apiFetch, formatVnd } from '@/lib/api';
import { useAppContext } from '@/lib/cart';

export default function StaffPwaPage() {
  const { auth, setAuth } = useAppContext();
  const [email, setEmail] = useState('cskh@techcamp.vn');
  const [password, setPassword] = useState('TechCamp@2026!');

  const [qrToken, setQrToken] = useState('');
  const [place, setPlace] = useState<'COUNTER' | 'DELIVERY'>('COUNTER');
  const [scannedOrder, setScannedOrder] = useState<any>(null);
  const [collectedDeposit, setCollectedDeposit] = useState(0);
  const [returnOrderCode, setReturnOrderCode] = useState('');
  const [hasDamage, setHasDamage] = useState(false);
  const [damageDesc, setDamageDesc] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<any>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuth({ accessToken: res.accessToken, user: res.user });
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (!auth || auth.user.role === 'CUSTOMER') {
    return (
      <div className="mx-auto max-w-md px-4 py-12">
        <div className="card-surface p-6 space-y-4">
          <h1 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <QrCode className="h-5 w-5 text-brand-600" /> PWA Nhân viên Kho &amp; Shipper
          </h1>
          <p className="text-xs text-slate-600">Đăng nhập bằng tài khoản CSKH hoặc Nhân viên giao hàng.</p>
          {error && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
          <form onSubmit={handleStaffLogin} className="space-y-3">
            <input value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border px-3 py-2 text-sm" />
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border px-3 py-2 text-sm" />
            <button type="submit" className="btn-primary w-full">Đăng nhập PWA</button>
          </form>
        </div>
      </div>
    );
  }

  const scanQr = async () => {
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<any>('/warehouse/scan-qr', {
        method: 'POST',
        token: auth.accessToken,
        body: JSON.stringify({ token: qrToken.trim(), place }),
      });
      setScannedOrder(res);
      setCollectedDeposit(res.payOnReceiveDeposit);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const confirmHandover = async () => {
    setError('');
    try {
      const res = await apiFetch<any>('/warehouse/handover', {
        method: 'POST',
        token: auth.accessToken,
        body: JSON.stringify({
          publicOrderCode: scannedOrder.publicOrderCode,
          qrToken: qrToken.trim(),
          place,
          collectedRemainingDeposit: collectedDeposit,
          collectionChannel: 'CASH',
          checklist: { accessoriesOk: true, bodyClean: true },
          photos: ['/uploads/handover/demo.jpg'],
        }),
      });
      setMessage(`Bàn giao thành công đơn ${res.publicOrderCode} -> ${res.status} (QR đã vô hiệu).`);
      setScannedOrder(null);
      setQrToken('');
    } catch (e: any) {
      setError(e.message);
    }
  };

  const confirmReturn = async () => {
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<any>('/warehouse/return', {
        method: 'POST',
        token: auth.accessToken,
        body: JSON.stringify({
          publicOrderCode: returnOrderCode.trim(),
          place,
          hasDamage,
          damageDescription: damageDesc,
          photos: ['/uploads/return/demo.jpg'],
        }),
      });
      setMessage(`Đã nhận trả đơn ${res.publicOrderCode} -> ${res.status}. Phí trễ: ${formatVnd(res.lateFee)}.`);
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 space-y-6">
      <div className="card-surface p-4 flex items-center justify-between bg-slate-900 text-white">
        <div>
          <h1 className="text-base font-bold">PWA Vận hành Kho / Giao nhận</h1>
          <p className="text-xs text-slate-300">{auth.user.fullName} ({auth.user.role})</p>
        </div>
        <select value={place} onChange={(e) => setPlace(e.target.value as any)} className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs">
          <option value="COUNTER">Tại quầy (CSKH)</option>
          <option value="DELIVERY">Giao tận nơi (Shipper)</option>
        </select>
      </div>

      {message && <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 flex items-center gap-2"><CheckCircle2 className="h-4 w-4" />{message}</div>}
      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

      {/* Handover Flow */}
      <div className="card-surface p-5 space-y-4">
        <h2 className="text-base font-bold flex items-center gap-2"><PackageCheck className="h-5 w-5 text-brand-600" /> 1. Quét QR nhận đơn &amp; Bàn giao</h2>
        <div className="flex gap-2">
          <input
            value={qrToken}
            onChange={(e) => setQrToken(e.target.value)}
            placeholder="Nhập / quét token QR nhận đơn"
            className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
          <button onClick={scanQr} className="btn-primary"><Camera className="h-4 w-4" /> Quét QR</button>
        </div>

        {scannedOrder && (
          <div className="rounded-xl bg-slate-50 p-4 space-y-3 border border-slate-200">
            <p className="text-sm font-bold">Đơn {scannedOrder.publicOrderCode} — {scannedOrder.customerName}</p>
            <ul className="text-xs text-slate-600 space-y-1">
              {scannedOrder.items?.map((it: any, idx: number) => (
                <li key={idx}>• {it.model_name} — Serial: <strong>{it.serial}</strong> (Barcode: {it.barcode})</li>
              ))}
            </ul>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Thu phần cọc còn lại (yêu cầu: {formatVnd(scannedOrder.payOnReceiveDeposit)})
              </label>
              <input
                type="number"
                value={collectedDeposit}
                onChange={(e) => setCollectedDeposit(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
              />
            </div>
            <button onClick={confirmHandover} className="btn-primary w-full">Xác nhận thu đủ cọc &amp; Bàn giao</button>
          </div>
        )}
      </div>

      {/* Return Inspection Flow */}
      <div className="card-surface p-5 space-y-4">
        <h2 className="text-base font-bold flex items-center gap-2"><RotateCcw className="h-5 w-5 text-outdoor-600" /> 2. Nhận trả &amp; Kiểm tra thiết bị</h2>
        <input
          value={returnOrderCode}
          onChange={(e) => setReturnOrderCode(e.target.value)}
          placeholder="Nhập mã đơn công khai (VD: TC-261203-...)"
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={hasDamage} onChange={(e) => setHasDamage(e.target.checked)} />
          Phát hiện hư hỏng / thiếu phụ kiện (tạo biên bản &amp; chuyển bảo trì)
        </label>
        {hasDamage && (
          <input
            value={damageDesc}
            onChange={(e) => setDamageDesc(e.target.value)}
            placeholder="Mô tả tình trạng hư hỏng..."
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        )}
        <button onClick={confirmReturn} className="btn-secondary w-full">Hoàn tất kiểm tra &amp; Nhận trả</button>
      </div>
    </div>
  );
}
