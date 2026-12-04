import type { Metadata } from 'next';
import Link from 'next/link';
import { FALLBACK_MODELS, safeServerGet } from '@/lib/api';
import { ModelDetailClient } from '@/components/ModelDetailClient';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const fallback = FALLBACK_MODELS.find((m) => m.slug === slug) || FALLBACK_MODELS[0];
  const model = await safeServerGet<any>(`/models/${slug}`, { ...fallback, reviews: [] });
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';

  return {
    title: model.seo_title || `Thuê ${model.name} giá từ ${Math.round(Number(model.price_day) / 1000)}k/ngày | TechCamp`,
    description: model.seo_description || model.description,
    alternates: { canonical: `${siteUrl}/san-pham/${slug}` },
    openGraph: {
      title: `Thuê ${model.name} — TechCamp Rental`,
      description: model.description,
      url: `${siteUrl}/san-pham/${slug}`,
      type: 'website',
    },
  };
}

export default async function ModelDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const fallback = FALLBACK_MODELS.find((m) => m.slug === slug) || FALLBACK_MODELS[0];
  const model = await safeServerGet<any>(`/models/${slug}`, { ...fallback, reviews: [], combos: [] });
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Product',
        name: model.name,
        sku: model.sku,
        image: `${siteUrl}${model.image_url}`,
        description: model.description,
        offers: {
          '@type': 'Offer',
          priceCurrency: 'VND',
          price: String(model.price_day),
          availability: Number(model.total_units ?? 1) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          url: `${siteUrl}/san-pham/${model.slug}`,
        },
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: '4.9',
          reviewCount: String(Math.max(1, model.reviews?.length || 12)),
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Trang chủ', item: `${siteUrl}/` },
          { '@type': 'ListItem', position: 2, name: model.category_name, item: `${siteUrl}/thiet-bi?category=${model.category_slug}` },
          { '@type': 'ListItem', position: 3, name: model.name },
        ],
      },
    ],
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <nav className="mb-4 text-xs text-slate-500 flex gap-2">
        <Link href="/" className="hover:underline">Trang chủ</Link> /
        <Link href={`/thiet-bi?category=${model.category_slug}`} className="hover:underline">{model.category_name}</Link> /
        <span className="text-slate-900 font-medium">{model.name}</span>
      </nav>
      <ModelDetailClient model={model} />
    </div>
  );
}
