import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { CatalogBrowser } from '@/components/CatalogBrowser';

export const metadata: Metadata = {
  title: 'Danh sách Thiết bị cho thuê — Máy ảnh, Flycam, Đồ dã ngoại | TechCamp',
  description: 'Lọc thiết bị công nghệ và đồ cắm trại theo ngày, ca sáng/chiều, giá thuê và tình trạng sẵn sàng.',
};

export default function CatalogPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Đang tải danh sách thiết bị...</div>}>
      <CatalogBrowser />
    </Suspense>
  );
}
