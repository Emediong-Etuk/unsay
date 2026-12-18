import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@unsay/core"],
  poweredByHeader: false,
  reactStrictMode: true,
};
export default config;
