import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The house player loads Zama's WebAssembly on the server, which only works from the package's own folder.
  serverExternalPackages: ["@zama-fhe/relayer-sdk", "node-tfhe", "node-tkms"],
  // An isolated page may use several threads, which Zama's library needs to seal a move quickly.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
        ],
      },
    ];
  },
  images: {
    formats: ["image/avif", "image/webp"],
  },
};

export default nextConfig;
