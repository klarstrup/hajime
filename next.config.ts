import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    turbopackRustReactCompiler: true,
    turbopackGc: true,
    turbopackLazyDynamicImports: true,
    turbopackPluginRuntimeStrategy: "workerThreads",
    turbopackChunking: {
      generateComponentChunks: true,
    },
    useCacheTimeout: 600,
    // Build the pages in one process: the sources' throttling, backoff and
    // caches live in its memory, and pages built in other processes would
    // each fetch every source again, from the same sites at the same time
    cpus: 1,
  },
  staticPageGenerationTimeout: 600,
  reactCompiler: true,
  cacheComponents: true,
  partialPrefetching: true,
  logging: { fetches: { fullUrl: true } },
  reactStrictMode: true,
  typedRoutes: true,
  typescript: { ignoreBuildErrors: true },
  turbopack: {
    rules: {
      "*.svg": {
        loaders: ["@svgr/webpack"],
        as: "*.js",
      },
    },
  },
};

export default nextConfig;
