'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search, SlidersHorizontal } from 'lucide-react';
import { apiFetch, FALLBACK_CATEGORIES, FALLBACK_MODELS, formatVnd } from '@/lib/api';
import { getTracker } from '@/components/TrackerProvider';

export function CatalogBrowser() {
  const searchParams = useSearchParams();
  const [q, setQ] = useState(searchParams.get('q') || '');
  const [category, setCategory] = useState(searchParams.get('category') || '');
  const [startDate, setStartDate] = useState(
    searchParams.get('startDate') || new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10),
  );
  const [startShift, setStartShift] = useState<'MORNING' | 'AFTERNOON'>(
    (searchParams.get('startShift') as 'MORNING' | 'AFTERNOON') || 'MORNING',
  );
  const [days, setDays] = useState(searchParams.get('days') || '1.5');
  const [priceMax, setPriceMax] = useState(searchParams.get('priceMax') || '');
  const [sort, setSort] = useState('rating');

  const [categories, setCategories] = useState<any[]>(FALLBACK_CATEGORIES);
  const [models, setModels] = useState<any[]>(FALLBACK_MODELS);
  const [loading, setLoading] = useState(false);

  const loadModels = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (category) qs.set('category', category);
      if (startDate) qs.set('startDate', startDate);
      if (startShift) qs.set('startShift', startShift);
      if (days) qs.set('days', days);
      if (priceMax) qs.set('priceMax', priceMax);
      if (sort) qs.set('sort', sort);

      const data = await apiFetch<any[]>(`/models?${qs.toString()}`);
      setModels(data);
      getTracker()?.track('search', { props: { q, category, days, resultsCount: data.length } });
    } catch {
      // keep fallback filtered locally if API offline
      const needle = q.trim().toLowerCase();
      setModels(
        FALLBACK_MODELS.filter(
          (m) =>
            (!category || m.category_slug === category) &&
            (!needle || m.name.toLowerCase().includes(needle)),
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    apiFetch<any[]>('/categories').then(setCategories).catch(() => undefined);
  }, []);

  useEffect(() => {
    loadModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, sort]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-slate-900">Tìm kiếm &amp; Kiểm tra lịch khả dụng theo ca</h1>
        <p className="text-sm text-slate-600 mt-1">
          Hỗ trợ tìm kiếm tiếng Việt không dấu (VD: &quot;may anh&quot;, &quot;leu cam trai&quot;) và kiểm tra từng mã Unit theo ca.
        </p>
      </div>

      {/* Filter bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadModels();
        }}
        className="card-surface p-4 mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6 items-end"
      >
        <div className="lg:col-span-2">
          <label className="block text-xs font-semibold text-slate-600 mb-1">Từ khóa (có dấu / không dấu)</label>
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="VD: may anh, flycam, leu..."
              className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Danh mục</label>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
            <option value="">Tất cả (8 danh mục)</option>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Ngày &amp; Ca bắt đầu</label>
          <div className="flex gap-1.5">
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-xl border border-slate-300 px-2 py-2 text-xs" />
            <select value={startShift} onChange={(e) => setStartShift(e.target.value as any)} className="rounded-xl border border-slate-300 px-2 py-2 text-xs">
              <option value="MORNING">Sáng</option>
              <option value="AFTERNOON">Chiều</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Số ngày &amp; Giá tối đa</label>
          <div className="flex gap-1.5">
            <select value={days} onChange={(e) => setDays(e.target.value)} className="w-1/2 rounded-xl border border-slate-300 px-2 py-2 text-xs">
              <option value="0.5">0.5 ngày</option>
              <option value="1">1 ngày</option>
              <option value="1.5">1.5 ngày</option>
              <option value="2">2 ngày</option>
              <option value="3">3 ngày</option>
              <option value="7">7 ngày</option>
            </select>
            <input
              type="number"
              placeholder="Giá max"
              value={priceMax}
              onChange={(e) => setPriceMax(e.target.value)}
              className="w-1/2 rounded-xl border border-slate-300 px-2 py-2 text-xs"
            />
          </div>
        </div>
        <button type="submit" className="btn-primary w-full">
          <SlidersHorizontal className="h-4 w-4" /> Lọc ({models.length})
        </button>
      </form>

      <div className="flex items-center justify-between mb-4 text-xs text-slate-600">
        <span>{loading ? 'Đang kiểm tra lịch trống...' : `Tìm thấy ${models.length} mẫu thiết bị`}</span>
        <select value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs">
          <option value="rating">Đánh giá cao nhất</option>
          <option value="price_asc">Giá ngày thấp → cao</option>
          <option value="price_desc">Giá ngày cao → thấp</option>
        </select>
      </div>

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {models.map((m) => (
          <Link
            key={m.id}
            href={`/san-pham/${m.slug}?startDate=${startDate}&startShift=${startShift}&days=${days}`}
            className="card-surface overflow-hidden hover:border-brand-500 transition flex flex-col"
          >
            <div className="bg-slate-50 p-4">
              <img src={m.image_url} alt={m.name} className="h-36 w-full object-contain" />
            </div>
            <div className="p-4 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-brand-600">{m.category_name}</span>
                  <span className="text-[11px] text-amber-600 font-semibold">★ {m.avg_rating} ({m.review_count})</span>
                </div>
                <h2 className="mt-1 text-sm font-bold text-slate-900">{m.name}</h2>
                <p className="mt-1 text-xs text-slate-500 line-clamp-2">{m.description}</p>
              </div>
              <div className="mt-4 pt-3 border-t border-slate-100">
                <div className="flex items-baseline justify-between">
                  <span className="text-base font-extrabold text-brand-700">{formatVnd(m.price_day)}/ngày</span>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${Number(m.available_units) > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
                    {Number(m.available_units) > 0 ? `Còn ${m.available_units} Unit` : 'Hết ca này'}
                  </span>
                </div>
                {m.quote_preview != null && (
                  <p className="mt-1 text-xs font-medium text-slate-700">
                    Tổng thuê {days} ngày: <strong>{formatVnd(m.quote_preview)}</strong>
                  </p>
                )}
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
