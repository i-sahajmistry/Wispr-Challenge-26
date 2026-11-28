import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Load these from node_modules at runtime instead of bundling them: PGlite ships WASM and
  // data files that must stay next to its JS, and the Neon driver opens WebSockets.
  serverExternalPackages: ["@electric-sql/pglite", "@neondatabase/serverless"],
  // Ship the SQL migrations with the server functions; they run when the database opens.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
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
