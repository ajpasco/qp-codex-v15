import type { NextConfig } from "next";
import { PHASE_PRODUCTION_SERVER } from "next/constants";

export default function configuration(phase: string): NextConfig {
  const config: NextConfig = {
    poweredByHeader: false,
    devIndicators: false,
  };
  if (phase !== PHASE_PRODUCTION_SERVER) {
    const sha = process.env.RELEASE_SHA;
    if (!sha || !/^[a-f0-9]{40}$/.test(sha) || sha === "0".repeat(40)) {
      throw new Error("Invalid or missing setting: RELEASE_SHA");
    }
    config.env = { QUICK_POLL_BUILD_SHA: sha };
  }

  // Development and disposable checks share an origin through Next's local rewrite.
  const api = process.env.API_ORIGIN;
  if (api && !/^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/.test(api)) {
    throw new Error("Invalid setting: API_ORIGIN");
  }
  if (api) {
    config.rewrites = async () => [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  }
  return config;
}
