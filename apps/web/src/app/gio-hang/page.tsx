'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Clock, MapPin, Trash2, ArrowRight } from 'lucide-react';
import { calculateRentalQuote, ShiftType } from '@rental/shared';
import { apiFetch, formatVnd } from '@/lib/api';
import { useAppContext } from '@/lib/cart';
import { getTracker } from '@/components/TrackerProvider';

export default function CartPage() {
  const router = useRouter();
  const { cart, removeFromCart, updateCartSettings } = useAppContext();
  const [deliveryEst, setDeliveryEst] = useState<{ distanceKm: number; withinRadius: boolean } | null>(null);
  const [voucherResult, setVoucherResult] = useState<{ discount: number; error?: string } | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!cart.items.length) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-extrabold text-slate-900">Giỏ thuê đang trống</h1>
        <p className="text-sm text-slate-600">Hãy chọn máy ảnh, flycam hoặc đồ cắm trại theo ca sáng/chiều.</p>
        <Link href="/thiet-bi" className="btn-primary">Khám phá thiết bị</Link>
      </div>
    );
  }

  const estimateDelivery = async () => {
    if (!cart.deliveryAddress.trim()) return;
    try {
      const res = await apiFetch<any>('/delivery/estimate', {
        method: 'POST',
        body: JSON.stringify({ address: cart.deliveryAddress }),
      });
      setDeliveryEst(res);
    } catch (e: any) {
      alert(e.message);
    }
  };

  const checkVoucher = async () => {
    try {
      const quote = await apiFetch<any>('/pricing/quote', {
        method: 'POST',
        body: JSON.stringify({
          items: cart.items.map((i) => ({ modelId: i.modelId, qty: i.qty })),
          startDate: cart.startDate,
          startShift: cart.startShift,
          slotCount: cart.slotCount,
          depositOnlineRatio: cart.depositOnlineRatio,
          fulfillmentPickup: cart.fulfillmentPickup,
          fulfillmentReturn: cart.fulfillmentReturn,
          distanceKm: deliveryEst?.distanceKm || 0,
          voucherCode: cart.voucherCode,
        }),
      });
      setVoucherResult({ discount: quote.voucherDiscount });
    } catch (e: any) {
      setVoucherResult({ discount: 0, error: e.message });
    }
  };

  let localQuote: any = null;
  let quoteError = '';
  try {
    localQuote = calculateRentalQuote({
      items: cart.items.map((i) => ({
        modelId: String(i.modelId),
        name: i.name,
        qty: i.qty,
        minShifts: i.minSlots,
        priceDay: i.priceDay,
        priceHalfDay: i.priceHalfDay,
        priceWeek: i.priceWeek,
        depositAmount: i.depositAmount,
      })),
      startDate: cart.startDate,
      startShift: cart.startShift,
      slotCount: cart.slotCount,
      depositOnlineRatio: cart.depositOnlineRatio,
      fulfillmentPickup: cart.fulfillmentPickup,
      fulfillmentReturn: cart.fulfillmentReturn,
      distanceKm: deliveryEst?.distanceKm || 0,
    });
  } catch (e: any) {
    quoteError = e.message;
  }

  const holdRemaining = cart.holdExpiresAt ? Math.max(0, Math.floor((cart.holdExpiresAt - nowMs) / 1000)) : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold text-slate-900">Giỏ thuê &amp; Tính giá theo ca</h1>
        {holdRemaining != null && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
            <Clock className="h-3.5 w-3.5" /> Giữ chỗ còn: {Math.floor(holdRemaining / 60)}:{String(holdRemaining % 60).padStart(2, '0')}
          </span>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4">
          {cart.items.map((item) => (
            <div key={item.modelId} className="card-surface p-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <img src={item.imageUrl} alt={item.name} className="h-16 w-20 rounded-xl bg-slate-50 object-contain p-1" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{item.name}</h2>
                  <p className="text-xs text-slate-500">
                    SL: {item.qty} • {formatVnd(item.priceDay)}/ngày • Cọc: {formatVnd(item.depositAmount)}
                  </p>
                </div>
              </div>
              <button onClick={() => removeFromCart(item.modelId)} className="text-slate-400 hover:text-red-600 p-2">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}

          {/* Rental schedule & Delivery */}
          <div className="card-surface p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Lịch nhận / trả &amp; Hình thức giao nhận</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">Ngày bắt đầu</label>
                <input
                  type="date"
                  value={cart.startDate}
                  onChange={(e) => updateCartSettings({ startDate: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Ca bắt đầu</label>
                <select
                  value={cart.startShift}
                  onChange={(e) => updateCartSettings({ startShift: e.target.value as ShiftType })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="MORNING">Ca sáng (07:00)</option>
                  <option value="AFTERNOON">Ca chiều (12:00)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Thời lượng (ca)</label>
                <select
                  value={cart.slotCount}
                  onChange={(e) => updateCartSettings({ slotCount: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  {[1, 2, 3, 4, 5, 6, 8, 10, 14].map((s) => (
                    <option key={s} value={s}>{s / 2} ngày ({s} ca)</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-slate-600 mb-1">Nhận thiết bị</label>
                <select
                  value={cart.fulfillmentPickup}
                  onChange={(e) => updateCartSettings({ fulfillmentPickup: e.target.value as any })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="STORE_PICKUP">Tại cửa hàng (Quận 1)</option>
                  <option value="HOME_DELIVERY">Giao tận nơi (≤ 10 km)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Trả thiết bị</label>
                <select
                  value={cart.fulfillmentReturn}
                  onChange={(e) => updateCartSettings({ fulfillmentReturn: e.target.value as any })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="STORE_PICKUP">Tại cửa hàng (Quận 1)</option>
                  <option value="HOME_DELIVERY">Thu hồi tận nơi (≤ 10 km)</option>
                </select>
              </div>
            </div>

            {(cart.fulfillmentPickup === 'HOME_DELIVERY' || cart.fulfillmentReturn === 'HOME_DELIVERY') && (
              <div className="space-y-2 rounded-xl bg-slate-50 p-3">
                <label className="block text-xs font-semibold text-slate-700">Địa chỉ TP.HCM (bán kính ≤ 10 km từ Q.1)</label>
                <div className="flex gap-2">
                  <input
                    value={cart.deliveryAddress}
                    onChange={(e) => updateCartSettings({ deliveryAddress: e.target.value })}
                    placeholder="VD: 120 Phan Xích Long, Phú Nhuận, TP.HCM"
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                  />
                  <button type="button" onClick={estimateDelivery} className="btn-secondary">
                    <MapPin className="h-4 w-4" /> Tính km
                  </button>
                </div>
                {deliveryEst && (
                  <p className={`text-xs font-semibold ${deliveryEst.withinRadius ? 'text-emerald-700' : 'text-red-600'}`}>
                    Khoảng cách: {deliveryEst.distanceKm} km — {deliveryEst.withinRadius ? 'Hợp lệ trong vùng 10 km' : 'Ngoài bán kính phục vụ 10 km!'}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Summary */}
        <div className="lg:col-span-5">
          <div className="card-surface p-6 space-y-4 sticky top-24">
            <h2 className="text-lg font-bold text-slate-900">Tóm tắt thanh toán</h2>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mã giảm giá (Voucher)</label>
              <div className="flex gap-2">
                <input
                  value={cart.voucherCode}
                  onChange={(e) => updateCartSettings({ voucherCode: e.target.value.toUpperCase() })}
                  placeholder="VD: DALAT15, WELCOME10"
                  className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <button type="button" onClick={checkVoucher} className="btn-secondary">Áp dụng</button>
              </div>
              {voucherResult?.error && <p className="text-xs text-red-600 mt-1">{voucherResult.error}</p>}
              {voucherResult && !voucherResult.error && (
                <p className="text-xs text-emerald-700 mt-1">Giảm giá tiền thuê: -{formatVnd(voucherResult.discount)}</p>
              )}
            </div>

            <div>
              <div className="flex justify-between text-xs font-semibold text-slate-700 mb-1">
                <span>Tỷ lệ cọc thanh toán online (tối thiểu 30%)</span>
                <span className="text-brand-700">{Math.round(cart.depositOnlineRatio * 100)}%</span>
              </div>
              <input
                type="range"
                min={30}
                max={100}
                step={10}
                value={Math.round(cart.depositOnlineRatio * 100)}
                onChange={(e) => updateCartSettings({ depositOnlineRatio: Number(e.target.value) / 100 })}
                className="w-full accent-brand-600"
              />
            </div>

            {quoteError ? (
              <p className="rounded-xl bg-red-50 p-3 text-xs font-medium text-red-700">{quoteError}</p>
            ) : (
              localQuote && (
                <div className="space-y-2 border-t border-slate-200 pt-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Tiền thuê ({localQuote.days} ngày):</span>
                    <span>{formatVnd(localQuote.baseRent)}</span>
                  </div>
                  {voucherResult && voucherResult.discount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Voucher ({cart.voucherCode}):</span>
                      <span>-{formatVnd(voucherResult.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-600">Phí giao nhận ({localQuote.deliveryLegs} chiều):</span>
                    <span>{formatVnd(localQuote.deliveryFee)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Tổng tiền cọc:</span>
                    <span>{formatVnd(localQuote.totalDeposit)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-brand-700 border-t border-slate-100 pt-2">
                    <span>Thanh toán online ngay:</span>
                    <span>{formatVnd(localQuote.payNowTotal - (voucherResult?.discount || 0))}</span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>Phần cọc còn lại thu khi nhận:</span>
                    <span>{formatVnd(localQuote.payOnReceiveDeposit)}</span>
                  </div>
                </div>
              )
            )}

            <button
              disabled={Boolean(quoteError) || (deliveryEst ? !deliveryEst.withinRadius : false)}
              onClick={() => {
                getTracker()?.track('begin_checkout', {
                  props: { itemsCount: cart.items.length, voucherCode: cart.voucherCode },
                });
                router.push('/checkout');
              }}
              className="btn-primary w-full"
            >
              Tiến hành đặt thuê (Giữ chỗ 15 phút) <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
