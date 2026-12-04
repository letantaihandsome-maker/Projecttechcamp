import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@rental/shared', '@rental/tracker'],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
