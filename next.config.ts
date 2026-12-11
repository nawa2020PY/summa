import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Oculta el badge «N / Insights» de Next DevTools (solo desarrollo).
  devIndicators: false,
  // xlsx solo se usa en API Node (parseo Marangatu); no empaquetar en cliente.
  serverExternalPackages: ["xlsx"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
