import type { Metadata } from 'next';
import React, { Suspense } from 'react';
import './globals.css';
import { AppProvider } from '@/lib/cart';
import { TrackerProvider } from '@/components/TrackerProvider';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';

export const metadata: Metadata = {
  title: 'TechCamp Rental — Cho thuê Máy ảnh, Drone & Đồ dã ngoại TP.HCM',
  description:
    'Đặt thuê máy ảnh Sony/Canon, Flycam DJI, lều cắm trại Naturehike theo ca sáng/chiều hoặc theo tuần. Cọc online từ 30% qua VietQR, hợp đồng điện tử OTP.',
  manifest: '/manifest.webmanifest',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body className="min-h-screen flex flex-col">
        <AppProvider>
          <Suspense fallback={null}>
            <TrackerProvider>
              <Navbar />
              <main className="flex-1">{children}</main>
              <Footer />
            </TrackerProvider>
          </Suspense>
        </AppProvider>
      </body>
    </html>
  );
}
