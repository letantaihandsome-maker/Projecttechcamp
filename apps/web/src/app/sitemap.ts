import type { MetadataRoute } from 'next';
import { FALLBACK_MODELS, safeServerGet } from '@/lib/api';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  const models = await safeServerGet<Array<{ slug: string }>>('/models', FALLBACK_MODELS);
  const landings = await safeServerGet<Array<{ slug: string }>>('/landing-pages', [
    { slug: 'thue-may-anh-da-lat' },
    { slug: 'thue-lieu-cam-trai-da-lat' },
    { slug: 'thue-drone-quay-flycam-phu-quoc' },
    { slug: 'thue-thiet-bi-su-kien' },
  ]);

  const now = new Date();
  return [
    { url: `${baseUrl}/`, lastModified: now, changeFrequency: 'daily', priority: 1.0 },
    { url: `${baseUrl}/thiet-bi`, lastModified: now, changeFrequency: 'daily', priority: 0.9 },
    ...landings.map((lp) => ({
      url: `${baseUrl}/${lp.slug}`,
      lastModified: now,
      changeFrequency: 'weekly' as const,
      priority: 0.85,
    })),
    ...models.map((m) => ({
      url: `${baseUrl}/san-pham/${m.slug}`,
      lastModified: now,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
  ];
}
