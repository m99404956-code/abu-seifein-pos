import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: process.env.VITE_BASE || "./",
  server: {
    allowedHosts: [".adcproxy.io"],
  },
  preview: {
    allowedHosts: [".adcproxy.io"],
  },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["logo.png", "icons/icon-192.png", "icons/icon-512.png", "assets/catalog.pdf", "assets/catalog.csv"],
      manifest: {
        name: "أبو سيفين فون - كاشير",
        short_name: "أبو سيفين",
        description: "نظام مبيعات وإدارة طلبات الهواتف يعمل دون إنترنت",
        lang: "ar",
        dir: "rtl",
        start_url: ".",
        scope: ".",
        display: "standalone",
        orientation: "any",
        background_color: "#f7f8fa",
        theme_color: "#19212c",
        icons: [
          {
            src: "icons/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "icons/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,webmanifest,pdf,csv}"],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
});
