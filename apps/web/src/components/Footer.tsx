import Link from 'next/link';

export function Footer() {
  return (
    <footer className="mt-16 border-t border-slate-200 bg-slate-900 text-slate-300">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:grid-cols-2 md:grid-cols-4 sm:px-6">
        <div>
          <h3 className="text-base font-bold text-white">TechCamp Rental</h3>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            Nền tảng TMĐT cho thuê thiết bị công nghệ &amp; đồ dã ngoại theo ca linh hoạt. Chi nhánh 1: 123 Nguyễn Huệ, Quận 1, TP.HCM.
          </p>
        </div>
        <div>
          <h4 className="text-sm font-semibold text-white">Hành trình phổ biến</h4>
          <ul className="mt-2 space-y-1.5 text-xs">
            <li><Link href="/thue-may-anh-da-lat" className="hover:text-white">Thuê máy ảnh đi Đà Lạt</Link></li>
            <li><Link href="/thue-lieu-cam-trai-da-lat" className="hover:text-white">Thuê lều cắm trại Đà Lạt</Link></li>
            <li><Link href="/thue-drone-quay-flycam-phu-quoc" className="hover:text-white">Thuê Flycam đi Phú Quốc</Link></li>
            <li><Link href="/thue-thiet-bi-su-kien" className="hover:text-white">Thuê thiết bị sự kiện TP.HCM</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-semibold text-white">Quy định cho thuê</h4>
          <ul className="mt-2 space-y-1.5 text-xs text-slate-400">
            <li>Ca sáng 07:00–12:00 • Ca chiều 12:00–19:00</li>
            <li>Cọc online từ 30% qua PayOS/VietQR</li>
            <li>Miễn phí hủy/đổi lịch trước 24 giờ</li>
            <li>Ân hạn trả trễ 60 phút</li>
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-semibold text-white">Vận hành &amp; Quản trị</h4>
          <ul className="mt-2 space-y-1.5 text-xs">
            <li><Link href="/staff/pwa" className="hover:text-white">PWA Nhân viên kho &amp; Shipper</Link></li>
            <li><Link href="/tai-khoan" className="hover:text-white">Tra cứu đơn &amp; Mã QR nhận đơn</Link></li>
            <li><a href="http://localhost:5173" target="_blank" rel="noreferrer" className="hover:text-white">Admin &amp; Analytics Dashboard</a></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-800 py-4 text-center text-xs text-slate-500">
        © 2026 TechCamp Rental — Đồ án TMĐT ECOM430984 (B2C Rental + O2O)
      </div>
    </footer>
  );
}
