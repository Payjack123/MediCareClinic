import type { NextConfig } from "next";
import os from "os";
import path from "path";

function getLocalNetworkIPs(): string[] {
  const interfaces = os.networkInterfaces();
  const ips: string[] = [];

  for (const infos of Object.values(interfaces)) {
    for (const info of infos ?? []) {
      if (info.family === "IPv4" && !info.internal) {
        ips.push(info.address);
      }
    }
  }

  return ips;
}

const envAllowedOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  allowedDevOrigins: Array.from(new Set([...getLocalNetworkIPs(), ...envAllowedOrigins])),
  async redirects() {
    return [
      {
        source: '/landing/goi-kham/:path*',
        destination: '/landing/dat-lich',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
