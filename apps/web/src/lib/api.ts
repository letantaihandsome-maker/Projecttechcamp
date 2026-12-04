export const API_URL =
  typeof window === 'undefined'
    ? process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api'
    : process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';

export const FALLBACK_CATEGORIES = [
  { id: 1, name: 'Máy ảnh', slug: 'may-anh', model_count: 10 },
  { id: 2, name: 'Ống kính', slug: 'ong-kinh', model_count: 12 },
  { id: 3, name: 'Drone và flycam', slug: 'drone-flycam', model_count: 6 },
  { id: 4, name: 'Gimbal, phụ kiện quay', slug: 'gimbal-phu-kien', model_count: 8 },
  { id: 5, name: 'Laptop, máy tính bảng', slug: 'laptop-tablet', model_count: 6 },
  { id: 6, name: 'Lều, túi ngủ', slug: 'leu-tui-ngu', model_count: 12 },
  { id: 7, name: 'Balo, đồ trekking', slug: 'balo-trekking', model_count: 10 },
  { id: 8, name: 'Bếp, dụng cụ nấu', slug: 'bep-dung-cu', model_count: 8 },
];

export const FALLBACK_MODELS = [
  {
    id: 1,
    sku: 'SKU-001',
    name: 'Sony A7 III',
    brand: 'Sony',
    slug: 'thue-sony-a7-iii',
    description: 'Máy ảnh Mirrorless Full-frame quốc dân, quay 4K, 2 pin + thẻ 64GB.',
    price_day: 450000,
    price_half_day: 270000,
    price_week: 2250000,
    deposit_amount: 5000000,
    min_slots: 2,
    buffer_slots: 1,
    available_units: 4,
    avg_rating: '4.9',
    review_count: 37,
    category_name: 'Máy ảnh',
    category_slug: 'may-anh',
    image_url: '/images/models/may-anh.svg',
  },
  {
    id: 11,
    sku: 'SKU-011',
    name: 'Sony FE 24-70mm f/2.8 GM II',
    brand: 'Sony',
    slug: 'thue-sony-fe-24-70mm-f-2-8-gm-ii',
    description: 'Ống kính zoom đa dụng cao cấp G Master II, sắc nét toàn dải.',
    price_day: 350000,
    price_half_day: 210000,
    price_week: 1750000,
    deposit_amount: 4500000,
    min_slots: 2,
    buffer_slots: 1,
    available_units: 4,
    avg_rating: '4.8',
    review_count: 24,
    category_name: 'Ống kính',
    category_slug: 'ong-kinh',
    image_url: '/images/models/ong-kinh.svg',
  },
  {
    id: 23,
    sku: 'SKU-023',
    name: 'DJI Mini 4 Pro Fly More',
    brand: 'DJI',
    slug: 'thue-dji-mini-4-pro-fly-more',
    description: 'Flycam dưới 249g, quay dọc 4K/60fps HDR, đủ 3 pin bay 90 phút.',
    price_day: 450000,
    price_half_day: 270000,
    price_week: 2250000,
    deposit_amount: 4500000,
    min_slots: 2,
    buffer_slots: 1,
    available_units: 3,
    avg_rating: '4.9',
    review_count: 19,
    category_name: 'Drone và flycam',
    category_slug: 'drone-flycam',
    image_url: '/images/models/drone-flycam.svg',
  },
  {
    id: 43,
    sku: 'SKU-043',
    name: 'Lều Glamping 4 người Naturehike Village 6',
    brand: 'Naturehike',
    slug: 'thue-leu-glamping-4-nguoi-naturehike-village-6',
    description: 'Lều tự bung 2 lớp thoáng mát, chống mưa PU3000mm, dựng trong 3 phút.',
    price_day: 200000,
    price_half_day: 120000,
    price_week: 1000000,
    deposit_amount: 1200000,
    min_slots: 2,
    buffer_slots: 1,
    available_units: 4,
    avg_rating: '4.8',
    review_count: 29,
    category_name: 'Lều, túi ngủ',
    category_slug: 'leu-tui-ngu',
    image_url: '/images/models/leu-tui-ngu.svg',
  },
];

export async function apiFetch<T>(
  path: string,
  options?: RequestInit & { token?: string },
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options?.headers as Record<string, string>),
  };
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(Array.isArray(errBody.message) ? errBody.message.join(', ') : errBody.message || 'API Error');
  }
  return res.json() as Promise<T>;
}

export async function safeServerGet<T>(path: string, fallback: T): Promise<T> {
  try {
    return await apiFetch<T>(path);
  } catch {
    return fallback;
  }
}

export function formatVnd(amount: number | string | null | undefined): string {
  const n = Number(amount || 0);
  return `${n.toLocaleString('vi-VN')}đ`;
}
