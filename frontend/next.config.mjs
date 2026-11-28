export default {
  output: "standalone",
  trailingSlash: Boolean(process.env.DEV_API_ORIGIN),
  async rewrites() {
    const origin = process.env.DEV_API_ORIGIN;
    return origin ? [{ source: "/api/:path*/", destination: `${origin}/api/:path*/` }] : [];
  },
};
