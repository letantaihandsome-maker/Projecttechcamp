'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Calendar, CheckCircle2, ShoppingBag, Shield } from 'lucide-react';
import { calculateUnitBaseRent, ShiftType } from '@rental/shared';
import { apiFetch, formatVnd } from '@/lib/api';
import { useAppContext } from '@/lib/cart';
import { getTracker } from '@/components/TrackerProvider';

export function ModelDetailClient({ model }: { model: any }) {
  const router = useRouter();
  const { addToCart } = useAppContext();

  const [startDate, setStartDate] = useState(
    new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10),
  );
  const [startShift, setStartShift] = useState<ShiftType>('MORNING');
  const [slotCount, setSlotCount] = useState<number>(Math.max(Number(model.min_slots || 2), 3));
  const [qty, setQty] = useState(1);
  const [grid, setGrid] = useState<any[]>([]);
  const [addedMsg, setAddedMsg] = useState('');

  useEffect(() => {
    getTracker()?.track('product_view', {
      modelId: String(model.id),
      props: { category: model.category_slug, name: model.name },
    });
    const month = startDate.slice(0, 7);
    apiFetch<{ grid: any[] }>(`/availability/grid?modelId=${model.id}&month=${month}`)
      .then((res) => setGrid(res.grid.slice(0, 14)))
      .catch(() => setGrid([]));
  }, [model.id, model.category_slug, model.name, startDate]);

  const effectiveDay = model.sale_day_price ? Number(model.sale_day_price) : Number(model.price_day);
  const { rent } = calculateUnitBaseRent(
    slotCount,
    effectiveDay,
    model.sale_day_price ? null : Number(model.price_half_day),
    Number(model.price_week),
  );
  const totalRent = rent * qty;
  const totalDeposit = Number(model.deposit_amount) * qty;

  const handleAdd = () => {
    addToCart({
      modelId: Number(model.id),
      name: model.name,
      slug: model.slug,
      imageUrl: model.image_url,
      qty,
      minSlots: Number(model.min_slots || 2),
      priceDay: Number(model.price_day),
      priceHalfDay: Number(model.price_half_day),
      priceWeek: Number(model.price_week),
      depositAmount: Number(model.deposit_amount),
    });
    getTracker()?.track('add_to_cart', {
      modelId: String(model.id),
      props: { slotCount, qty, totalRent },
    });
    setAddedMsg('Đã thêm vào giỏ thuê!');
  };

  return (
    <div className="space-y-8">
      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left: Image & Specs */}
        <div className="lg:col-span-6 space-y-4">
          <div className="card-surface p-8 flex items-center justify-center bg-slate-50">
            <img src={model.image_url} alt={model.name} className="h-64 w-full object-contain" />
          </div>
          <div className="card-surface p-5">
            <h2 className="text-sm font-bold text-slate-900 mb-2">Thông số &amp; Phụ kiện đi kèm</h2>
            <p className="text-sm text-slate-600 mb-3">{model.description}</p>
            {Array.isArray(model.accessories_json) && (
              <ul className="space-y-1 text-xs text-slate-600">
                {model.accessories_json.map((acc: string, idx: number) => (
                  <li key={idx} className="flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> {acc}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Right: Pricing & Slot Booking */}
        <div className="lg:col-span-6 space-y-4">
          <div className="card-surface p-6 space-y-4">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
                {model.category_name}
              </span>
              <span className="text-xs text-slate-500">SKU: {model.sku} • Tối thiểu {Number(model.min_slots) / 2} ngày</span>
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900">{model.name}</h1>

            <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center">
              <div>
                <p className="text-[11px] text-slate-500">Nửa ngày (1 ca)</p>
                <p className="text-sm font-bold text-slate-900">{formatVnd(model.price_half_day)}</p>
              </div>
              <div className="border-x border-slate-200">
                <p className="text-[11px] text-slate-500">1 ngày (2 ca)</p>
                <p className="text-sm font-extrabold text-brand-700">{formatVnd(effectiveDay)}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">1 tuần (7 ngày)</p>
                <p className="text-sm font-bold text-outdoor-600">{formatVnd(model.price_week)}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Ngày nhận</label>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Ca bắt đầu</label>
                <select value={startShift} onChange={(e) => setStartShift(e.target.value as ShiftType)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
                  <option value="MORNING">Ca sáng (07:00–12:00)</option>
                  <option value="AFTERNOON">Ca chiều (12:00–19:00)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Thời lượng (bước 0,5 ngày)</label>
                <select value={slotCount} onChange={(e) => setSlotCount(Number(e.target.value))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
                  {Array.from({ length: 14 }, (_, idx) => idx + 1)
                    .filter((s) => s >= Number(model.min_slots || 1))
                    .map((s) => (
                      <option key={s} value={s}>
                        {s / 2} ngày ({s} ca)
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Số lượng</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={qty}
                  onChange={(e) => setQty(Math.max(1, Number(e.target.value)))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="rounded-xl border border-brand-100 bg-brand-50/70 p-4 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600">Tiền thuê ({slotCount / 2} ngày × {qty}):</span>
                <span className="font-bold text-slate-900">{formatVnd(totalRent)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Tiền cọc cố định (online ≥ 30%):</span>
                <span className="font-bold text-slate-900">{formatVnd(totalDeposit)}</span>
              </div>
              {totalRent + totalDeposit >= 5_000_000 && (
                <p className="text-[11px] text-amber-700 flex items-center gap-1 pt-1">
                  <Shield className="h-3.5 w-3.5" /> Đơn từ 5.000.000đ yêu cầu xác thực lại khuôn mặt (BR-03).
                </p>
              )}
            </div>

            {addedMsg && <p className="text-xs font-semibold text-emerald-700">{addedMsg}</p>}

            <div className="flex gap-3">
              <button onClick={handleAdd} className="btn-secondary flex-1">
                <ShoppingBag className="h-4 w-4" /> Thêm vào giỏ
              </button>
              <button
                onClick={() => {
                  handleAdd();
                  router.push('/gio-hang');
                }}
                className="btn-primary flex-1"
              >
                Đặt thuê ngay
              </button>
            </div>
          </div>

          {/* Shift Availability Grid (Ngày x Ca) */}
          {grid.length > 0 && (
            <div className="card-surface p-5">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-3">
                <Calendar className="h-4 w-4 text-brand-600" /> Lưới khả dụng 7 ngày đầu tháng
              </h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {grid.map((cell) => (
                  <div
                    key={cell.slot}
                    className={`rounded-lg border p-2 text-xs ${
                      cell.isClosed
                        ? 'bg-slate-100 border-slate-200 text-slate-400'
                        : cell.availableUnits > 0
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    <p className="font-semibold">{cell.date.slice(5)} • {cell.shift === 'MORNING' ? 'Sáng' : 'Chiều'}</p>
                    <p className="text-[11px]">
                      {cell.isClosed ? 'Đóng cửa' : `Còn ${cell.availableUnits}/${cell.totalUnits}`}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Reviews */}
      <div className="card-surface p-6">
        <h2 className="text-lg font-bold text-slate-900 mb-4">
          Đánh giá thực tế từ khách hàng ({model.reviews?.length || 0})
        </h2>
        {model.reviews?.length ? (
          <div className="grid gap-4 md:grid-cols-2">
            {model.reviews.map((rev: any) => (
              <div key={rev.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800">{rev.author_name}</span>
                  <span className="text-amber-500 font-bold">{'★'.repeat(rev.rating)}</span>
                </div>
                {rev.location_tag && (
                  <span className="mt-1 inline-block rounded bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">
                    Chuyến đi: {rev.location_tag}
                  </span>
                )}
                <p className="mt-2 text-sm text-slate-700">{rev.content}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-slate-500">Chưa có đánh giá nào được hiển thị cho mẫu này.</p>
        )}
      </div>
    </div>
  );
}
