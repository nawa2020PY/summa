import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Permite abrir el servidor de desarrollo desde otra computadora de la red local
  // (IP, nombre del equipo o nombre .local).
  allowedDevOrigins: [
    "127.0.0.1",
    "*.*.*.*",
    "*",
    "*.*",
    "*.*.*",
    "*.local",
    "*.lan",
    "*.home",
  ],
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
