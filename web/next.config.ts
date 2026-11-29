import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Opening the dev server by hostname (a cloud workspace, a tunnel) is blocked unless allowed here:
  // without it the page loads but its scripts do not, so nothing responds to clicks.
  // Extra hosts: DEV_ORIGINS="host1,host2" in the environment.
  allowedDevOrigins: ["*.workspaces.corp.win.ia55.net", ...(process.env.DEV_ORIGINS?.split(",").map((h) => h.trim()).filter(Boolean) ?? [])],
  cacheComponents: true,
  // Load these from node_modules at runtime instead of bundling them: PGlite ships WASM and
  // data files that must stay next to its JS, and the Neon driver opens WebSockets.
  serverExternalPackages: ["@electric-sql/pglite", "@neondatabase/serverless"],
  // Ship the SQL migrations with the server functions; they run when the database opens.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  partialPrefetching: true,
  // Tailwind runs through PostCSS (postcss.config.mjs), which works with both Turbopack and webpack.
};

export default nextConfig;
