import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Oculta el badge «N / Insights» de Next DevTools (solo desarrollo).
  devIndicators: false,
  // xlsx se carga en runtime vía createRequire en marangatu-sheet (API Node).
  // No listarlo en serverExternalPackages: en Windows/red Turbopack a veces
  // falla con "Can't resolve 'xlsx'" aunque esté en node_modules.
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
