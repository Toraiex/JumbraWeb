const api = process.env.API_URL || "http://127.0.0.1:8080";
export default {
  devIndicators: false,
  output: "standalone",
  async rewrites() {
    // Vercel routes /api directly to the Go service in the root vercel.json.
    if (process.env.VERCEL === "1" && !process.env.API_URL) return [];
    return [{ source: "/api/:path*", destination: api + "/api/:path*" }];
  }
};
