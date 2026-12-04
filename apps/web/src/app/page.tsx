import Link from 'next/link';
import { ArrowRight, Calendar, Compass, ShieldCheck, Sparkles, Truck } from 'lucide-react';
import { FALLBACK_CATEGORIES, FALLBACK_MODELS, formatVnd, safeServerGet } from '@/lib/api';

export default async function HomePage() {
  const [categories, models, combos, flashSales] = await Promise.all([
    safeServerGet<any[]>('/categories', FALLBACK_CATEGORIES),
    safeServerGet<any[]>('/models?sort=rating', FALLBACK_MODELS),
    safeServerGet<any[]>('/combos', []),
    safeServerGet<any[]>('/flash-sales', []),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {/* Hero Banner & Quick Shift Search */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-600 to-slate-900 p-6 text-white shadow-xl sm:p-10">
        <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7 space-y-4">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" /> Thuê theo ca Sáng / Chiều — Gói tuần chỉ bằng 5 ngày
            </span>
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-5xl leading-tight">
              Thuê Máy Ảnh, Flycam &amp; Đồ Dã Ngoại Chuẩn Hành Trình
            </h1>
            <p className="max-w-2xl text-sm sm:text-base text-blue-100">
              Quản lý lịch khả dụng theo từng mã Serial/Barcode, đặt cọc online từ 30% qua VietQR PayOS, ký hợp đồng điện tử OTP và nhận mã QR nhận đơn ngay.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link href="/thiet-bi" className="rounded-xl bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-300 transition">
                Tìm thiết bị ngay
              </Link>
              <Link href="/thue-may-anh-da-lat?utm_source=web&utm_medium=organic&utm_campaign=dalat_home" className="rounded-xl bg-white/15 px-5 py-3 text-sm font-semibold text-white hover:bg-white/25 transition">
                Combo đi Đà Lạt
              </Link>
            </div>
          </div>

          <form action="/thiet-bi" method="GET" className="lg:col-span-5 rounded-2xl bg-white p-5 text-slate-900 shadow-lg space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Calendar className="h-4 w-4 text-brand-600" /> Kiểm tra lịch trống theo ca
            </h2>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Thiết bị cần tìm (hỗ trợ không dấu)</label>
              <input
                name="q"
                placeholder="VD: may anh, sony a7, leu..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Ngày nhận</label>
                <input
                  type="date"
                  name="startDate"
                  defaultValue={new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Ca bắt đầu</label>
                <select name="startShift" defaultValue="MORNING" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
                  <option value="MORNING">Ca sáng (07:00)</option>
                  <option value="AFTERNOON">Ca chiều (12:00)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Thời lượng thuê</label>
              <select name="days" defaultValue="1.5" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
                <option value="0.5">0,5 ngày (1 ca — phụ kiện)</option>
                <option value="1">1 ngày (2 ca)</option>
                <option value="1.5">1,5 ngày (3 ca)</option>
                <option value="2">2 ngày (4 ca)</option>
                <option value="3">3 ngày (6 ca)</option>
                <option value="7">1 tuần (giá ưu đãi)</option>
              </select>
            </div>
            <button type="submit" className="btn-primary w-full">
              Tìm thiết bị còn trống <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </section>

      {/* Value props */}
      <section className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="card-surface p-4 flex items-start gap-3">
          <ShieldCheck className="h-6 w-6 text-brand-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold">Không lo trùng lịch (Serial/Barcode)</h3>
            <p className="text-xs text-slate-600 mt-1">Giữ chỗ 15 phút trong transaction CSDL, gán đích danh thiết bị đã kiểm định.</p>
          </div>
        </div>
        <div className="card-surface p-4 flex items-start gap-3">
          <Truck className="h-6 w-6 text-outdoor-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold">Nhận tại Quận 1 hoặc giao 10 km</h3>
            <p className="text-xs text-slate-600 mt-1">Phí giao tự động theo km đường bộ, kiểm tra máy trực tiếp khi bàn giao.</p>
          </div>
        </div>
        <div className="card-surface p-4 flex items-start gap-3">
          <Compass className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold">Hoàn tiền 100% trước 24 giờ</h3>
            <p className="text-xs text-slate-600 mt-1">Chính sách hủy/đổi lịch minh bạch, cọc online linh hoạt từ 30%.</p>
          </div>
        </div>
      </section>

      {/* Categories */}
      <section className="mt-10">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-slate-900">8 Danh mục thiết bị</h2>
          <Link href="/thiet-bi" className="text-sm font-semibold text-brand-600 hover:underline">Xem tất cả →</Link>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {categories.map((c) => (
            <Link
              key={c.slug}
              href={`/thiet-bi?category=${c.slug}`}
              className="card-surface p-3 text-center hover:border-brand-500 hover:shadow-md transition"
            >
              <img src={`/images/models/${c.slug}.svg`} alt={c.name} className="mx-auto h-14 w-20 object-contain" />
              <p className="mt-2 text-xs font-bold text-slate-800 line-clamp-2">{c.name}</p>
              <p className="text-[11px] text-slate-500">{c.model_count} mẫu</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Flash Sale */}
      {flashSales.length > 0 && (
        <section className="mt-10 rounded-3xl bg-amber-50 border border-amber-200 p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold text-amber-950">⚡ Flash Sale khung giờ vàng (-20%)</h2>
            <span className="text-xs font-semibold text-amber-800">Giới hạn suất đặt</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {flashSales.map((fs) => (
              <Link key={fs.id} href={`/san-pham/${fs.model_slug}`} className="card-surface p-4 hover:border-amber-400 transition">
                <div className="flex items-center gap-3">
                  <img src={fs.image_url} alt={fs.model_name} className="h-16 w-20 rounded-lg object-contain bg-slate-50" />
                  <div>
                    <p className="text-sm font-bold text-slate-900">{fs.model_name}</p>
                    <p className="text-xs text-slate-400 line-through">{formatVnd(fs.original_day_price)}/ngày</p>
                    <p className="text-base font-extrabold text-red-600">{formatVnd(fs.sale_day_price)}/ngày</p>
                    <p className="text-[11px] text-amber-700">Còn {Number(fs.quota) - Number(fs.sold)} suất</p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Featured Models */}
      <section className="mt-10">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-slate-900">Thiết bị thuê nhiều nhất</h2>
          <Link href="/thiet-bi" className="text-sm font-semibold text-brand-600 hover:underline">Lọc đa tiêu chí →</Link>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {models.slice(0, 8).map((m) => (
            <Link
              key={m.id}
              href={`/san-pham/${m.slug}`}
              className="card-surface overflow-hidden hover:border-brand-500 hover:shadow-md transition flex flex-col"
            >
              <div className="bg-slate-50 p-4 flex items-center justify-center">
                <img src={m.image_url} alt={m.name} className="h-36 w-full object-contain" />
              </div>
              <div className="p-4 flex-1 flex flex-col justify-between">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-brand-600">{m.category_name}</span>
                  <h3 className="mt-1 text-sm font-bold text-slate-900 line-clamp-2">{m.name}</h3>
                  <p className="mt-1 text-xs text-slate-500 line-clamp-2">{m.description}</p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-end justify-between">
                  <div>
                    <p className="text-base font-extrabold text-brand-700">{formatVnd(m.price_day)}<span className="text-xs font-normal text-slate-500">/ngày</span></p>
                    <p className="text-[11px] text-slate-500">Cọc: {formatVnd(m.deposit_amount)}</p>
                  </div>
                  <span className="rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700">
                    Sẵn sàng: {m.available_units}
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Combos */}
      {combos.length > 0 && (
        <section className="mt-12">
          <h2 className="text-xl font-bold text-slate-900 mb-4">Combo gói thuê tiết kiệm</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {combos.slice(0, 3).map((cb) => (
              <div key={cb.id} className="card-surface p-5 flex flex-col justify-between">
                <div>
                  <span className="inline-block rounded-full bg-outdoor-500/10 px-2.5 py-0.5 text-xs font-semibold text-outdoor-600">
                    Tiết kiệm 15%
                  </span>
                  <h3 className="mt-2 text-base font-bold text-slate-900">{cb.name}</h3>
                  <ul className="mt-2 space-y-1 text-xs text-slate-600">
                    {Array.isArray(cb.items) && cb.items.map((it: any, idx: number) => (
                      <li key={idx}>• {it.qty}x {it.name}</li>
                    ))}
                  </ul>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                  <span className="text-lg font-extrabold text-brand-700">{formatVnd(cb.combo_price)}/ngày</span>
                  <Link href="/thue-may-anh-da-lat" className="text-xs font-semibold text-brand-600 hover:underline">Xem chi tiết →</Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
