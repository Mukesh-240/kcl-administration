import type { NextConfig } from "next";

// ponytail: cacheComponents is off. Pages are client shells; every piece of data comes from /api/data.
const nextConfig: NextConfig = {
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
