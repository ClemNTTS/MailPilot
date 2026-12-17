import type { NextConfig } from "next";

const config: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  // Image Docker : serveur autonome, sans node_modules complet.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  async rewrites() {
    const backend =
      process.env.API_INTERNAL_URL || "http://backend:8000/api/v1";
    return [{ source: "/api/v1/:path*", destination: `${backend}/:path*` }];
  },
};

export default config;
