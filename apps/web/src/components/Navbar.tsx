'use client';

import React from 'react';
import Link from 'next/link';
import { Camera, ShoppingBag, User, QrCode, Compass } from 'lucide-react';
import { useAppContext } from '@/lib/cart';

export function Navbar() {
  const { cart, auth } = useAppContext();
  const totalQty = cart.items.reduce((s, i) => s + i.qty, 0);

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white">
            <Camera className="h-5 w-5" />
          </span>
          <div>
            <span className="block text-base font-bold tracking-tight text-slate-900">TechCamp Rental</span>
            <span className="block text-[11px] text-slate-500">Máy ảnh • Drone • Đồ dã ngoại TP.HCM</span>
          </div>
        </Link>

        <nav className="hidden items-center gap-5 text-sm font-medium text-slate-700 md:flex">
          <Link href="/thiet-bi" className="hover:text-brand-600">Tất cả thiết bị</Link>
          <Link href="/thue-may-anh-da-lat" className="inline-flex items-center gap-1 hover:text-brand-600">
            <Compass className="h-3.5 w-3.5 text-outdoor-600" /> Đi Đà Lạt
          </Link>
          <Link href="/thue-drone-quay-flycam-phu-quoc" className="hover:text-brand-600">Flycam Phú Quốc</Link>
          <Link href="/thue-lieu-cam-trai-da-lat" className="hover:text-brand-600">Cắm trại</Link>
          <Link href="/staff/pwa" className="inline-flex items-center gap-1 text-slate-500 hover:text-brand-600">
            <QrCode className="h-3.5 w-3.5" /> PWA Nhân viên
          </Link>
        </nav>

        <div className="flex items-center gap-2.5">
          <Link
            href="/gio-hang"
            className="relative inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <ShoppingBag className="h-4 w-4 text-brand-600" />
            <span className="hidden sm:inline">Giỏ thuê</span>
            {totalQty > 0 && (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-bold text-white">
                {totalQty}
              </span>
            )}
          </Link>
          <Link
            href="/tai-khoan"
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            <User className="h-4 w-4" />
            <span className="hidden sm:inline">{auth ? auth.user.fullName.split(' ').slice(-1)[0] : 'Tài khoản'}</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
