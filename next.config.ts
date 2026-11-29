import type { NextConfig } from "next";

/** Next.js application configuration. */
const nextConfig: NextConfig = {
  allowedDevOrigins: ["*.trycloudflare.com"],
  transpilePackages: ['ai', '@ai-sdk/react'],
  experimental: {
    turbopackFileSystemCacheForDev: false,
  },
  serverExternalPackages: ["pdf-parse", "pdfjs-dist", "pdfkit", "shiki"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self)" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
        ],
      },
    ];
  },
};

export default nextConfig;
