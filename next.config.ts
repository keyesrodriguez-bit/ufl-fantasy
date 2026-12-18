import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Fonts the recap card (next/og) reads from disk at request time.
  outputFileTracingIncludes: { "/leagues/[id]/recap/[week]": ["./assets/fonts/*.woff"] },
  partialPrefetching: true,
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
