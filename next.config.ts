import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    formats: ["image/avif", "image/webp"],
  },
  ...(process.env.NEXT_DEV_DIST_DIR
    ? { distDir: process.env.NEXT_DEV_DIST_DIR }
    : {}),
};

export default nextConfig;
