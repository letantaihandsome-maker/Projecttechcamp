# TechCamp Rental — Hệ thống TMĐT Cho thuê Thiết bị công nghệ & Đồ dã ngoại

Nền tảng TMĐT mô hình **B2C Rental E-commerce + O2O** triển khai theo đặc tả đồ án ECOM430984 (phiên bản 3.0).

## Cấu trúc dự án

- `packages/shared`: Kiểu dữ liệu, hằng số nghiệp vụ, công thức tính giá theo ca/ngày/tuần (`calculateRentalQuote`), quy tắc hủy 24h/50%, phí trễ 60p/150%, khoảng cách Haversine.
- `packages/tracker`: Trình thu thập sự kiện phía trình duyệt (`page_view`, `search`, `product_view`, `add_to_cart`, `begin_checkout`), UTM cookie 30 ngày, `sendBeacon`, consent banner.
- `db/`:
  - `migrations/`: Schema PostgreSQL (`btree_gist`, `pg_trgm`, `unaccent`, `EXCLUDE USING gist` chống chồng lịch, `daily_*`, `*_history`).
  - `triggers/`: Bảo vệ cột tài chính, vòng đời đơn, audit log tự động, temporal history, Admin role guard (`SEC-DB-06`, `SEC-DB-10`, `BR-13`).
  - `functions/`: Stored procedures PL/pgSQL (`sp_confirm_payment`, `sp_apply_voucher`, `sp_refund_deposit`, `sp_release_expired_holds`).
  - `views/`: View che dữ liệu nhạy cảm (`vw_orders_cskh_masked`, `vw_orders_warehouse`, `vw_sales_analytics`, `v_attribution`).
  - `policies/`: Row-Level Security (`SEC-DB-09`).
  - `seed/generate-seed.mjs`: Sinh dữ liệu mô phỏng 6 tháng (8 danh mục, 72 Model, 260 Unit, 180 khách hàng, 480 đơn thuê, 13.200 phiên UTM, ~37.700 sự kiện và các kịch bản bất thường bảo mật).
- `apps/api`: NestJS REST API (Auth Argon2id + JWT + RBAC, Catalog & tìm kiếm không dấu, Pricing & Distance OSM/OSRM, Booking & Hold 15p, eKYC AES-256-GCM, Hợp đồng PDF + OTP email, PayOS Sandbox Webhook HMAC, Kho/PWA Barcode Code 128, Tracking & Analytics Dashboard API).
- `apps/web`: Next.js App Router (Storefront SSR/SEO, JSON-LD, `sitemap.xml`, `robots.txt`, Lưới lịch ngày × ca, Giỏ hàng, Checkout 4 bước, Tài khoản & QR nhận đơn, PWA Nhân viên `/staff/pwa`).
- `apps/admin`: React + Apache ECharts + Leaflet (Dashboard 8 biểu đồ tương tác cross-filter/drill-down, Geo-map TP.HCM, Giám sát an toàn, Quản lý đơn/kho/RBAC/ngày đóng cửa, Xuất CSV đối soát).

## Khởi chạy nhanh bằng Docker Compose

```bash
cp .env.example .env
docker compose up -d postgres redis mailhog
npm install
npm run build --workspace=packages/shared
npm run db:migrate
npm run db:seed
```

Hoặc chạy toàn bộ hệ thống bằng Docker:

```bash
docker compose up --build
```

- Website khách hàng & PWA nhân viên: `http://localhost:3000`
- Admin & Analytics Dashboard: `http://localhost:5173`
- Backend API: `http://localhost:4000/api/health`
- Mailhog (hộp thư thử nghiệm OTP & email): `http://localhost:8025`

## Tài khoản Demo (sau khi chạy `npm run db:seed`)

- **Khách hàng**: `khach@techcamp.vn` / `Customer@2026!`
- **Chủ cửa hàng**: `owner@techcamp.vn` / `TechCamp@2026!`
- **Admin 1 / Admin 2**: `admin@techcamp.vn`, `admin2@techcamp.vn` / `TechCamp@2026!`
- **CSKH (Quầy & PWA)**: `cskh@techcamp.vn` / `TechCamp@2026!`
- **Shipper (PWA)**: `shipper@techcamp.vn` / `TechCamp@2026!`

## Kiểm thử

```bash
npm run test
```
