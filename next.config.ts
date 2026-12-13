import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The house player loads Zama's WebAssembly on the server, which only works from the package's own folder.
  serverExternalPackages: ["@zama-fhe/relayer-sdk", "node-tfhe", "node-tkms"],
  images: {
    formats: ["image/avif", "image/webp"],
  },
};

export default nextConfig;
