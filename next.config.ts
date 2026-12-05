import type { NextConfig } from "next";

export const ISOLATION_SECURITY_HEADERS = [
  {
    key: "Cross-Origin-Opener-Policy",
    value: "same-origin",
  },
  {
    key: "Cross-Origin-Embedder-Policy",
    value: "credentialless",
  },
  {
    key: "Cross-Origin-Resource-Policy",
    value: "cross-origin",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "gamepad=(self), fullscreen=(self), autoplay=(self)",
  },
] as const;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["7zip-bin"],
  outputFileTracingExcludes: {
    "*": [
      "./Nintendo/**",
      "./Super Nintendo/**",
      "./Game Boy Advance/**",
      "./PlayStation 1/**",
      "./PlayStation 2/**",
      "./Nintendo 64/**",
      "./Mega Drive/**",
      "./Game Boy Color/**",
      "./Nintendo DS/**",
      "./PSP/**",
      "./Atari 2600/**",
      "./Arcade/**",
      "./.normalized-media/**",
      "./.cache/**",
      "./node_modules/7zip-bin/**",
      "**/*.zip",
      "**/*.7z",
      "**/*.rar",
      "**/*.iso",
      "**/*.chd",
      "**/*.bin",
      "**/*.pbp",
      "**/*.nes",
      "**/*.smc",
      "**/*.sfc",
      "**/*.gba",
    ],
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "raw.githubusercontent.com",
      },
      {
        protocol: "https",
        hostname: "cdn.jsdelivr.net",
      },
      {
        protocol: "https",
        hostname: "thumbnails.libretro.com",
      },
      {
        protocol: "https",
        hostname: "**.r2.dev",
      },
      {
        protocol: "https",
        hostname: "**",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [...ISOLATION_SECURITY_HEADERS],
      },
      {
        source: "/api/rom/:path*",
        headers: [
          ...ISOLATION_SECURITY_HEADERS,
          {
            key: "Accept-Ranges",
            value: "bytes",
          },
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, HEAD, OPTIONS",
          },
          {
            key: "Access-Control-Allow-Headers",
            value: "Range, If-Range, Content-Type",
          },
          {
            key: "Access-Control-Expose-Headers",
            value: "Accept-Ranges, Content-Range, Content-Length, Content-Disposition, ETag",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
