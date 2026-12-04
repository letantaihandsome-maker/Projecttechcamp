import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CalendarOff,
  Download,
  LogOut,
  Package,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type * as echarts from 'echarts';
import { adminFetch, API_URL, formatVnd } from './lib/adminApi';
import { EChartBox } from './components/EChartBox';
import { GeoMapBox } from './components/GeoMapBox';

interface FilterState {
  from: string;
  to: string;
  category: string;
  utmSource: string;
  district: string;
}

export function App() {
  const [token, setToken] = useState<string>(() => localStorage.getItem('tc_admin_token') || '');
  const [user, setUser] = useState<any>(() => {
    try {
      const u = localStorage.getItem('tc_admin_user');
      return u ? JSON.parse(u) : null;
    } catch {
      return null;
    }
  });
  const [email, setEmail] = useState('owner@techcamp.vn');
  const [password, setPassword] = useState('TechCamp@2026!');
  const [authErr, setAuthErr] = useState('');

  const [tab, setTab] = useState<'dashboard' | 'orders' | 'inventory' | 'users' | 'security'>('dashboard');
  const [filters, setFilters] = useState<FilterState>(() => {
    const sp = new URLSearchParams(window.location.search);
    return {
      from: sp.get('from') || '2026-06-01',
      to: sp.get('to') || '2026-11-30',
      category: sp.get('category') || '',
      utmSource: sp.get('utmSource') || '',
      district: sp.get('district') || '',
    };
  });

  const [overview, setOverview] = useState<any>(null);
  const [alertsData, setAlertsData] = useState<any>({ alerts: [], suspiciousLogins: [] });
  const [orders, setOrders] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [usersList, setUsersList] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');

  // Closed day quick form
  const [closedDate, setClosedDate] = useState('2026-09-02');
  const [closedScope, setClosedScope] = useState<'FULL_DAY' | 'MORNING' | 'AFTERNOON'>('FULL_DAY');
  const [closedReason, setClosedReason] = useState('Nghỉ lễ Quốc Khánh');

  const updateFilters = useCallback((patch: Partial<FilterState>) => {
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      const qs = new URLSearchParams();
      if (next.from) qs.set('from', next.from);
      if (next.to) qs.set('to', next.to);
      if (next.category) qs.set('category', next.category);
      if (next.utmSource) qs.set('utmSource', next.utmSource);
      if (next.district) qs.set('district', next.district);
      window.history.replaceState(null, '', `?${qs.toString()}`);
      return next;
    });
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!token) return;
    const qs = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const [ov, al] = await Promise.all([
      adminFetch<any>(`/admin/dashboard/overview?${qs.toString()}`, token),
      adminFetch<any>('/admin/alerts', token),
    ]);
    setOverview(ov);
    setAlertsData(al);
  }, [token, filters]);

  useEffect(() => {
    if (!token) return;
    if (tab === 'dashboard' || tab === 'security') {
      loadDashboard().catch((e) => setActionErr(e.message));
    } else if (tab === 'orders') {
      adminFetch<any[]>('/admin/orders', token).then(setOrders).catch((e) => setActionErr(e.message));
    } else if (tab === 'inventory') {
      adminFetch<any[]>('/admin/inventory', token).then(setInventory).catch((e) => setActionErr(e.message));
    } else if (tab === 'users') {
      adminFetch<any[]>('/admin/users', token).then(setUsersList).catch((e) => setActionErr(e.message));
      adminFetch<any[]>('/admin/audit-logs', token).then(setAuditLogs).catch(() => undefined);
    }
  }, [token, tab, loadDashboard]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr('');
    try {
      const res = await fetch(`${API_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Đăng nhập thất bại');
      if (data.user?.role === 'CUSTOMER') {
        throw new Error('Tài khoản khách hàng không có quyền vào Admin / BI');
      }
      localStorage.setItem('tc_admin_token', data.accessToken);
      localStorage.setItem('tc_admin_user', JSON.stringify(data.user));
      setToken(data.accessToken);
      setUser(data.user);
    } catch (err: any) {
      setAuthErr(err.message);
    }
  };

  // ECharts options memoized
  const revenueOption = useMemo<echarts.EChartsOption>(() => {
    const rows = overview?.revenueSeries || [];
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['Doanh thu thuê', 'Số đơn'] },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18 }],
      xAxis: { type: 'category', data: rows.map((r: any) => r.day) },
      yAxis: [
        { type: 'value', name: 'VND' },
        { type: 'value', name: 'Đơn' },
      ],
      series: [
        {
          name: 'Doanh thu thuê',
          type: 'line',
          smooth: true,
          areaStyle: { opacity: 0.18 },
          itemStyle: { color: '#0f4c92' },
          data: rows.map((r: any) => Number(r.revenue)),
        },
        {
          name: 'Số đơn',
          type: 'bar',
          yAxisIndex: 1,
          itemStyle: { color: '#38bdf8' },
          data: rows.map((r: any) => Number(r.orders)),
        },
      ],
    };
  }, [overview]);

  const utilizationOption = useMemo<echarts.EChartsOption>(() => {
    const rows = (overview?.utilization || []).slice(0, 12);
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 160, right: 20, top: 20, bottom: 30 },
      xAxis: { type: 'value', max: 100, name: '%' },
      yAxis: {
        type: 'category',
        data: rows.map((r: any) => r.model_name).reverse(),
        axisLabel: { width: 145, overflow: 'truncate' },
      },
      series: [
        {
          name: 'Tỷ lệ sử dụng (%)',
          type: 'bar',
          itemStyle: { color: '#15803d', borderRadius: [0, 6, 6, 0] },
          data: rows.map((r: any) => Number(r.utilization_pct)).reverse(),
        },
      ],
    };
  }, [overview]);

  const funnelOption = useMemo<echarts.EChartsOption>(() => {
    const f = overview?.funnel || {};
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c}' },
      series: [
        {
          type: 'funnel',
          left: '10%',
          width: '80%',
          label: { position: 'inside', formatter: '{b}\n{c}' },
          data: [
            { value: Number(f.sessions || 0), name: 'Phiên truy cập' },
            { value: Number(f.product_views || 0), name: 'Xem thiết bị' },
            { value: Number(f.add_to_carts || 0), name: 'Thêm giỏ' },
            { value: Number(f.begin_checkouts || 0), name: 'Checkout' },
            { value: Number(f.purchases || 0), name: 'Thanh toán' },
          ],
        },
      ],
    };
  }, [overview]);

  const channelsOption = useMemo<echarts.EChartsOption>(() => {
    const rows = overview?.channels || [];
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['Doanh thu (VND)', 'Tỷ lệ chuyển đổi (%)'] },
      xAxis: { type: 'category', data: rows.map((r: any) => `${r.utm_source}/${r.utm_medium}`) },
      yAxis: [
        { type: 'value', name: 'Doanh thu' },
        { type: 'value', name: 'CR %' },
      ],
      series: [
        {
          name: 'Doanh thu (VND)',
          type: 'bar',
          itemStyle: { color: '#1665c0', borderRadius: [6, 6, 0, 0] },
          data: rows.map((r: any) => ({ value: Number(r.revenue), utmSource: r.utm_source })),
        },
        {
          name: 'Tỷ lệ chuyển đổi (%)',
          type: 'line',
          yAxisIndex: 1,
          itemStyle: { color: '#f59e0b' },
          data: rows.map((r: any) => Number(r.conversion_rate)),
        },
      ],
    };
  }, [overview]);

  const roiOption = useMemo<echarts.EChartsOption>(() => {
    const rows = (overview?.roi || []).slice(0, 8);
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['Doanh thu thuê', 'Giá vốn mua'] },
      xAxis: {
        type: 'category',
        data: rows.map((r: any) => r.model_name),
        axisLabel: { rotate: 20, width: 100, overflow: 'truncate' },
      },
      yAxis: { type: 'value' },
      series: [
        { name: 'Doanh thu thuê', type: 'bar', itemStyle: { color: '#10b981' }, data: rows.map((r: any) => Number(r.rent_revenue)) },
        { name: 'Giá vốn mua', type: 'bar', itemStyle: { color: '#94a3b8' }, data: rows.map((r: any) => Number(r.capital_cost)) },
      ],
    };
  }, [overview]);

  const damageOption = useMemo<echarts.EChartsOption>(() => {
    const rows = overview?.damageRate || [];
    return {
      tooltip: { trigger: 'axis' },
      xAxis: {
        type: 'category',
        data: rows.map((r: any) => `${r.customer_segment} • ${r.fulfillment_pickup === 'HOME_DELIVERY' ? 'Giao tận nơi' : 'Tại quầy'}`),
      },
      yAxis: { type: 'value', name: '% hư hỏng' },
      series: [
        {
          name: 'Tỷ lệ hư hỏng (%)',
          type: 'bar',
          itemStyle: { color: '#ef4444', borderRadius: [6, 6, 0, 0] },
          data: rows.map((r: any) => Number(r.damage_rate_pct)),
        },
      ],
    };
  }, [overview]);

  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
          <h1 className="text-xl font-extrabold text-slate-900">TechCamp BI &amp; Admin Portal</h1>
          <p className="text-xs text-slate-500">Đăng nhập với vai trò Chủ cửa hàng, Admin hoặc CSKH.</p>
          {authErr && <p className="rounded-xl bg-red-50 p-3 text-xs text-red-700">{authErr}</p>}
          <form onSubmit={handleLogin} className="space-y-3">
            <input value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="Email nhân viên" />
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="Mật khẩu" />
            <button type="submit" className="w-full rounded-xl bg-blue-700 py-2.5 text-sm font-semibold text-white hover:bg-blue-800">
              Đăng nhập hệ thống BI
            </button>
          </form>
          <div className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600 space-y-1">
            <p className="font-semibold">Tài khoản Demo (mật khẩu chung: <code>TechCamp@2026!</code>):</p>
            <p>Chủ cửa hàng: <code>owner@techcamp.vn</code></p>
            <p>Admin: <code>admin@techcamp.vn</code> • CSKH: <code>cskh@techcamp.vn</code></p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 bg-slate-900 text-white px-6 py-3 flex flex-wrap items-center justify-between gap-4 shadow">
        <div className="flex items-center gap-6">
          <span className="font-extrabold text-base tracking-tight">TechCamp BI Dashboard</span>
          <nav className="flex flex-wrap gap-1.5 text-xs font-semibold">
            {[
              ['dashboard', 'Analytics (8 Biểu đồ)', BarChart3],
              ['orders', 'Đơn thuê', Activity],
              ['inventory', 'Kho 260 Unit', Package],
              ['users', 'Nhân viên & Audit', Users],
              ['security', 'Giám sát An toàn', ShieldAlert],
            ].map(([id, label, Icon]: any) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${tab === id ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="text-slate-300">{user?.fullName} ({user?.role})</span>
          <button
            onClick={() => {
              localStorage.removeItem('tc_admin_token');
              localStorage.removeItem('tc_admin_user');
              setToken('');
              setUser(null);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 hover:bg-slate-700"
          >
            <LogOut className="h-3.5 w-3.5" /> Thoát
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] p-6 space-y-6">
        {actionMsg && <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{actionMsg}</div>}
        {actionErr && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">{actionErr}</div>}

        {tab === 'dashboard' && (
          <>
            {/* Global Filter Bar */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-end gap-3 shadow-sm">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Từ ngày</label>
                <input type="date" value={filters.from} onChange={(e) => updateFilters({ from: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Đến ngày</label>
                <input type="date" value={filters.to} onChange={(e) => updateFilters({ to: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Danh mục</label>
                <select value={filters.category} onChange={(e) => updateFilters({ category: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs">
                  <option value="">Tất cả</option>
                  <option value="may-anh">Máy ảnh</option>
                  <option value="ong-kinh">Ống kính</option>
                  <option value="drone-flycam">Drone &amp; Flycam</option>
                  <option value="leu-tui-ngu">Lều &amp; Túi ngủ</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Nguồn UTM</label>
                <select value={filters.utmSource} onChange={(e) => updateFilters({ utmSource: e.target.value })} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs">
                  <option value="">Tất cả kênh</option>
                  <option value="google">google / organic</option>
                  <option value="facebook">facebook / paid_social</option>
                  <option value="direct">direct</option>
                  <option value="zalo">zalo / referral</option>
                  <option value="email">email / crm</option>
                  <option value="tiktok">tiktok / social</option>
                  <option value="affiliate">affiliate</option>
                </select>
              </div>
              {(filters.category || filters.utmSource || filters.district) && (
                <button
                  onClick={() => updateFilters({ category: '', utmSource: '', district: '' })}
                  className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-200"
                >
                  Xóa cross-filter ({[filters.category, filters.utmSource, filters.district].filter(Boolean).join(', ')}) ✕
                </button>
              )}
              <a
                href={`${API_URL}/admin/reports/export?from=${filters.from}&to=${filters.to}`}
                onClick={(e) => {
                  e.preventDefault();
                  fetch(`${API_URL}/admin/reports/export?from=${filters.from}&to=${filters.to}`, {
                    headers: { Authorization: `Bearer ${token}` },
                  })
                    .then((r) => r.blob())
                    .then((blob) => {
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'techcamp-reconciliation.csv';
                      a.click();
                    });
                }}
                className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" /> Xuất đối soát CSV
              </a>
            </div>

            {/* 5 KPI Cards */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <p className="text-xs text-slate-500">Tổng doanh thu</p>
                <p className="mt-1 text-xl font-extrabold text-blue-700">{formatVnd(overview?.kpi?.total_revenue)}</p>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <p className="text-xs text-slate-500">Số đơn thuê</p>
                <p className="mt-1 text-xl font-extrabold text-slate-900">{overview?.kpi?.total_orders ?? 0}</p>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <p className="text-xs text-slate-500">Đơn quá hạn (OVERDUE)</p>
                <p className="mt-1 text-xl font-extrabold text-amber-600">{overview?.kpi?.overdue_orders ?? 0}</p>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <p className="text-xs text-slate-500">Đơn hủy / No-show</p>
                <p className="mt-1 text-xl font-extrabold text-slate-700">{overview?.kpi?.cancelled_orders ?? 0}</p>
              </div>
              <div className="rounded-2xl bg-red-50 border border-red-200 p-4 shadow-sm">
                <p className="text-xs text-red-700 font-semibold">Cảnh báo an toàn mở</p>
                <p className="mt-1 text-xl font-extrabold text-red-700">{overview?.security?.open_alerts ?? 0}</p>
              </div>
            </div>

            {/* Row 1: Charts 1, 2, 3 */}
            <div className="grid gap-6 lg:grid-cols-3">
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <h2 className="text-sm font-bold mb-2">① Doanh thu &amp; Số đơn theo thời gian</h2>
                <EChartBox option={revenueOption} />
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <h2 className="text-sm font-bold mb-2">② Tỷ lệ sử dụng tài sản theo Model (%)</h2>
                <EChartBox option={utilizationOption} />
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <h2 className="text-sm font-bold mb-2">③ Geo-map đơn hàng TP.HCM (bấm quận để lọc)</h2>
                <GeoMapBox
                  points={overview?.geo || []}
                  selectedDistrict={filters.district}
                  onSelectDistrict={(d) => updateFilters({ district: filters.district === d ? '' : d })}
                />
              </div>
            </div>

            {/* Row 2: Charts 4, 5, 6 */}
            <div className="grid gap-6 lg:grid-cols-3">
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <h2 className="text-sm font-bold mb-2">④ Phễu chuyển đổi hành vi</h2>
                <EChartBox option={funnelOption} />
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <h2 className="text-sm font-bold mb-2">⑤ Nguồn Traffic (bấm cột để cross-filter)</h2>
                <EChartBox
                  option={channelsOption}
                  onChartClick={(params) => {
                    const src = params?.data?.utmSource;
                    if (src) updateFilters({ utmSource: filters.utmSource === src ? '' : src });
                  }}
                />
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <h2 className="text-sm font-bold mb-2">⑥ ROI &amp; Hoàn vốn theo Thiết bị</h2>
                <EChartBox option={roiOption} />
              </div>
            </div>

            {/* Row 3: Charts 7 & 8 */}
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
                <h2 className="text-sm font-bold mb-2">⑦ Tỷ lệ hư hỏng theo Nhóm khách &amp; Hình thức nhận</h2>
                <EChartBox option={damageOption} />
              </div>
              <div className="rounded-2xl bg-white border border-red-200 p-4 shadow-sm">
                <h2 className="text-sm font-bold text-red-800 flex items-center gap-2 mb-3">
                  <AlertTriangle className="h-4 w-4" /> ⑧ Giám sát An toàn Vận hành
                </h2>
                <div className="grid grid-cols-2 gap-3 text-xs mb-4">
                  <div className="rounded-xl bg-slate-50 p-3">
                    <p className="text-slate-500">Đăng nhập sai (7 ngày)</p>
                    <p className="text-lg font-bold text-slate-900">{overview?.security?.failed_logins_7d ?? 0}</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <p className="text-slate-500">Webhook sai chữ ký HMAC</p>
                    <p className="text-lg font-bold text-red-600">{overview?.security?.invalid_signatures ?? 0}</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <p className="text-slate-500">Click referral ảo bị chặn</p>
                    <p className="text-lg font-bold text-amber-700">{overview?.security?.invalid_referral_clicks ?? 0}</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <p className="text-slate-500">Lỗi thanh toán / hết hạn</p>
                    <p className="text-lg font-bold text-slate-900">{overview?.security?.payment_errors ?? 0}</p>
                  </div>
                </div>
                <div className="space-y-2 max-h-40 overflow-auto">
                  {(alertsData.alerts || []).slice(0, 4).map((al: any) => (
                    <div key={al.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs">
                      <div>
                        <span className="font-bold text-red-700">[{al.severity}] {al.alert_type}</span>
                        <p className="text-slate-600">{al.message}</p>
                      </div>
                      {al.status === 'OPEN' && (
                        <button
                          onClick={async () => {
                            await adminFetch(`/admin/alerts/${al.id}/resolve`, token, { method: 'POST' });
                            loadDashboard();
                          }}
                          className="rounded bg-slate-900 px-2 py-1 text-[11px] text-white"
                        >
                          Xử lý
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}

        {tab === 'orders' && (
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
            <h2 className="text-lg font-bold mb-4">Quản lý Đơn thuê (100 đơn gần nhất)</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-slate-50 text-slate-600">
                  <tr>
                    <th className="p-2.5">Mã đơn</th>
                    <th className="p-2.5">Khách hàng</th>
                    <th className="p-2.5">Ngày / Ca</th>
                    <th className="p-2.5">Quận</th>
                    <th className="p-2.5">Trạng thái</th>
                    <th className="p-2.5">Tiền thuê</th>
                    <th className="p-2.5">Tổng cọc</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {orders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold text-blue-700">{o.public_order_code}</td>
                      <td className="p-2.5">{o.customer_name}</td>
                      <td className="p-2.5">{String(o.start_date).slice(0, 10)} ({o.start_shift})</td>
                      <td className="p-2.5">{o.district}</td>
                      <td className="p-2.5"><span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold">{o.status}</span></td>
                      <td className="p-2.5">{formatVnd(o.total_rent)}</td>
                      <td className="p-2.5">{formatVnd(o.deposit_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'inventory' && (
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
            <h2 className="text-lg font-bold mb-4">Kho Thiết bị theo Serial / Barcode ({inventory.length} Unit)</h2>
            <div className="overflow-x-auto max-h-[600px]">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="p-2.5">Barcode</th>
                    <th className="p-2.5">Serial</th>
                    <th className="p-2.5">Model</th>
                    <th className="p-2.5">Danh mục</th>
                    <th className="p-2.5">Trạng thái</th>
                    <th className="p-2.5">Giá vốn</th>
                    <th className="p-2.5">Số lượt thuê</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {inventory.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono">{u.barcode}</td>
                      <td className="p-2.5 font-mono">{u.serial}</td>
                      <td className="p-2.5 font-semibold">{u.model_name}</td>
                      <td className="p-2.5">{u.category_name}</td>
                      <td className="p-2.5"><span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700 font-semibold">{u.status}</span></td>
                      <td className="p-2.5">{formatVnd(u.purchase_cost)}</td>
                      <td className="p-2.5">{u.rent_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-4">
              <h2 className="text-lg font-bold">Nhân viên &amp; Phân quyền RBAC (BR-13)</h2>
              <div className="space-y-2">
                {usersList.filter((u) => u.user_type === 'EMPLOYEE').map((emp) => (
                  <div key={emp.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-xs">
                    <div>
                      <p className="font-bold">{emp.full_name} ({emp.employee_code})</p>
                      <p className="text-slate-500">{emp.email}</p>
                    </div>
                    <select
                      value={emp.role}
                      onChange={async (e) => {
                        setActionErr('');
                        setActionMsg('');
                        try {
                          await adminFetch(`/admin/users/${emp.id}/roles`, token, {
                            method: 'PUT',
                            body: JSON.stringify({ role: e.target.value }),
                          });
                          setActionMsg(`Đã cập nhật vai trò cho ${emp.email}`);
                          adminFetch<any[]>('/admin/users', token).then(setUsersList);
                        } catch (err: any) {
                          setActionErr(err.message);
                        }
                      }}
                      className="rounded-lg border border-slate-300 px-2 py-1 font-semibold"
                    >
                      <option value="ADMIN">ADMIN</option>
                      <option value="OWNER">OWNER</option>
                      <option value="CSKH">CSKH</option>
                      <option value="SHIPPER">SHIPPER</option>
                    </select>
                  </div>
                ))}
              </div>

              <div className="border-t pt-4 space-y-2">
                <h3 className="text-sm font-bold flex items-center gap-1.5"><CalendarOff className="h-4 w-4" /> Khai báo ngày đóng cửa (BR-15)</h3>
                <div className="grid grid-cols-3 gap-2">
                  <input type="date" value={closedDate} onChange={(e) => setClosedDate(e.target.value)} className="rounded-lg border px-2 py-1.5 text-xs" />
                  <select value={closedScope} onChange={(e) => setClosedScope(e.target.value as any)} className="rounded-lg border px-2 py-1.5 text-xs">
                    <option value="FULL_DAY">Cả ngày</option>
                    <option value="MORNING">Ca sáng</option>
                    <option value="AFTERNOON">Ca chiều</option>
                  </select>
                  <button
                    onClick={async () => {
                      setActionErr('');
                      try {
                        const res = await adminFetch<any>('/admin/closed-days', token, {
                          method: 'POST',
                          body: JSON.stringify({ date: closedDate, scope: closedScope, reason: closedReason }),
                        });
                        setActionMsg(`Đã khai báo ngày đóng cửa ${closedDate}. Đơn ảnh hưởng: ${res.impactedOrders?.length || 0}`);
                      } catch (err: any) {
                        setActionErr(err.message);
                      }
                    }}
                    className="rounded-lg bg-slate-900 text-white text-xs font-semibold px-3 py-1.5"
                  >
                    Lưu ngày nghỉ
                  </button>
                </div>
                <input value={closedReason} onChange={(e) => setClosedReason(e.target.value)} className="w-full rounded-lg border px-2 py-1.5 text-xs" placeholder="Lý do đóng cửa" />
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
              <h2 className="text-lg font-bold mb-3">Nhật ký kiểm toán (Audit Log)</h2>
              <div className="space-y-2 max-h-[460px] overflow-auto text-xs">
                {auditLogs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                    <span className="font-bold text-slate-800">{log.entity} • {log.action}</span>
                    <span className="text-slate-400 ml-2">{new Date(log.at).toLocaleString('vi-VN')}</span>
                    <p className="text-[11px] text-slate-600 mt-0.5">Actor: {log.actor_email || log.actor_id || 'SYSTEM'}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'security' && (
          <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
            <h2 className="text-lg font-bold text-red-700">Chi tiết Giám sát An toàn &amp; Đợt đăng nhập bất thường</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-slate-50">
                  <tr>
                    <th className="p-2.5">Email mục tiêu</th>
                    <th className="p-2.5">IP Hash</th>
                    <th className="p-2.5">Số lần sai</th>
                    <th className="p-2.5">Lần cuối</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(alertsData.suspiciousLogins || []).map((row: any, i: number) => (
                    <tr key={i}>
                      <td className="p-2.5 font-semibold">{row.email}</td>
                      <td className="p-2.5 font-mono text-slate-500">{String(row.ip_hash).slice(0, 16)}...</td>
                      <td className="p-2.5 font-bold text-red-600">{row.attempts}</td>
                      <td className="p-2.5">{new Date(row.last_attempt).toLocaleString('vi-VN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
