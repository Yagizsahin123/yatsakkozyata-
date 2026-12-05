import type { NextConfig } from "next";

// Not: Bu tek kullanıcılı, tamamen dinamik bir yönetim paneli olduğu için
// Cache Components / Partial Prefetching kapalı tutuluyor (klasik dinamik model).
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  serverExternalPackages: ["sharp"],
};

export default nextConfig;
