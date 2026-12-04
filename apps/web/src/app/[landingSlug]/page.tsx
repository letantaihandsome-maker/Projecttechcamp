import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Compass, HelpCircle, Tag } from 'lucide-react';
import { FALLBACK_MODELS, formatVnd, safeServerGet } from '@/lib/api';

const FALLBACK_LANDINGS: Record<string, any> = {
  'thue-may-anh-da-lat': {
    slug: 'thue-may-anh-da-lat',
    title: 'Thuê máy ảnh đi Đà Lạt giá tốt — Giao nội thành TP.HCM, đầy đủ phụ kiện',
    meta_description: 'Thuê máy ảnh Sony, Canon, Fujifilm mang đi Đà Lạt. Giá theo ca linh hoạt, gói tuần tiết kiệm.',
    hero_subtitle: 'Sẵn sàng cho chuyến săn mây Đà Lạt với Sony A7 III, ống kính góc rộng & combo tiết kiệm 15%.',
    content_md: 'Nhận thiết bị tại cửa hàng Quận 1 (hoặc giao tận nơi trong bán kính 10 km TP.HCM) trước chuyến đi Đà Lạt. Ưu đãi gói tuần chỉ bằng 5 ngày thuê.',
    faq_json: [
      { q: 'Khách đi Đà Lạt nhận máy ảnh ở đâu?', a: 'Quý khách nhận máy tại cửa hàng Quận 1, TP.HCM hoặc đặt giao tận nơi nội thành trước giờ khởi hành.' },
      { q: 'Thuê đi Đà Lạt có ưu đãi gì?', a: 'Áp dụng mã FBDALAT / DALAT15 giảm 15% tiền thuê.' },
    ],
    featuredModels: FALLBACK_MODELS.slice(0, 3),
  },
  'thue-lieu-cam-trai-da-lat': {
    slug: 'thue-lieu-cam-trai-da-lat',
    title: 'Thuê lều cắm trại đi Đà Lạt, Hồ Trị An — Chống mưa tốt, gấp gọn',
    meta_description: 'Cho thuê lều glamping 4 người, túi ngủ -5°C, bếp gas dã ngoại sạch sẽ.',
    hero_subtitle: 'Đồ dã ngoại vệ sinh sạch sẽ sau mỗi đơn, đầy đủ cọc lều, dây chằng và đèn lều.',
    content_md: 'Lều Naturehike Village 6, Cloud Up 2, túi ngủ lông vũ giữ ấm -5°C phù hợp thời tiết se lạnh Đà Lạt.',
    faq_json: [],
    featuredModels: FALLBACK_MODELS.slice(2, 4),
  },
  'thue-drone-quay-flycam-phu-quoc': {
    slug: 'thue-drone-quay-flycam-phu-quoc',
    title: 'Thuê Drone quay Flycam đi Phú Quốc, Nha Trang — Đủ 3 pin Fly More',
    meta_description: 'Thuê DJI Mini 4 Pro, DJI Air 3, Mavic 3 quay du lịch biển đảo.',
    hero_subtitle: 'Ghi lại toàn cảnh biển xanh từ trên cao với flycam 4K nhỏ gọn.',
    content_md: 'Tất cả drone đều kèm 3 pin Fly More Combo và thẻ nhớ 128GB.',
    faq_json: [],
    featuredModels: FALLBACK_MODELS.slice(1, 3),
  },
  'thue-thiet-bi-su-kien': {
    slug: 'thue-thiet-bi-su-kien',
    title: 'Thuê thiết bị quay chụp sự kiện, đám cưới, kỷ yếu tại TP.HCM',
    meta_description: 'Cho thuê máy ảnh full-frame, ống kính 70-200mm GM, gimbal RS4 Pro, micro và đèn LED.',
    hero_subtitle: 'Giải pháp thiết bị chuyên nghiệp cho ekip quay chụp sự kiện tại TP.HCM.',
    content_md: 'Hỗ trợ thuê theo ca sáng/chiều (0.5 ngày) hoặc trọn ngày.',
    faq_json: [],
    featuredModels: FALLBACK_MODELS.slice(0, 3),
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ landingSlug: string }>;
}): Promise<Metadata> {
  const { landingSlug } = await params;
  const fallback = FALLBACK_LANDINGS[landingSlug];
  if (!fallback) return { title: 'TechCamp Rental' };
  const lp = await safeServerGet<any>(`/landing-pages/${landingSlug}`, fallback);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  return {
    title: lp.title,
    description: lp.meta_description,
    alternates: { canonical: `${siteUrl}/${landingSlug}` },
    openGraph: { title: lp.title, description: lp.meta_description, url: `${siteUrl}/${landingSlug}` },
  };
}

export default async function LandingPage({
  params,
  searchParams,
}: {
  params: Promise<{ landingSlug: string }>;
  searchParams: Promise<{ utm_campaign?: string }>;
}) {
  const { landingSlug } = await params;
  const sp = await searchParams;
  const fallback = FALLBACK_LANDINGS[landingSlug];
  if (!fallback) notFound();

  const lp = await safeServerGet<any>(`/landing-pages/${landingSlug}`, fallback);
  const faqs: Array<{ q: string; a: string }> = Array.isArray(lp.faq_json) ? lp.faq_json : [];

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 space-y-8">
      {faqs.length > 0 && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
      )}

      <section className="rounded-3xl bg-gradient-to-r from-outdoor-600 to-brand-700 p-8 text-white shadow-lg">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold">
          <Compass className="h-3.5 w-3.5" /> Landing Page theo nhu cầu
        </span>
        <h1 className="mt-3 text-3xl font-extrabold sm:text-4xl">{lp.title}</h1>
        <p className="mt-2 max-w-3xl text-sm sm:text-base text-emerald-50">{lp.hero_subtitle}</p>
        {sp.utm_campaign && (
          <div className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950">
            <Tag className="h-4 w-4" /> Ưu đãi chiến dịch {sp.utm_campaign}: Nhập mã <code className="underline">DALAT15</code> giảm 15% tiền thuê!
          </div>
        )}
      </section>

      <section className="card-surface p-6 text-sm leading-relaxed text-slate-700">
        {lp.content_md}
      </section>

      <section>
        <h2 className="text-xl font-bold text-slate-900 mb-4">Thiết bị khuyên dùng cho hành trình này</h2>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {(lp.featuredModels || []).map((m: any) => (
            <Link key={m.id} href={`/san-pham/${m.slug}`} className="card-surface overflow-hidden hover:border-brand-500 transition">
              <div className="bg-slate-50 p-4">
                <img src={m.image_url} alt={m.name} className="h-32 w-full object-contain" />
              </div>
              <div className="p-4">
                <h3 className="text-sm font-bold text-slate-900">{m.name}</h3>
                <p className="mt-2 text-base font-extrabold text-brand-700">{formatVnd(m.price_day)}/ngày</p>
                <p className="text-xs text-slate-500">Cọc: {formatVnd(m.deposit_amount)}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {faqs.length > 0 && (
        <section className="card-surface p-6 space-y-3">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-brand-600" /> Câu hỏi thường gặp (FAQ)
          </h2>
          {faqs.map((f, idx) => (
            <div key={idx} className="border-t border-slate-100 pt-3">
              <h3 className="text-sm font-bold text-slate-900">{f.q}</h3>
              <p className="mt-1 text-sm text-slate-600">{f.a}</p>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
