export default {
  output: "standalone",
  trailingSlash: Boolean(process.env.DEV_API_ORIGIN),
  async headers() {
    return [{
      source: "/voice/:name([a-f0-9]{24}).mp3",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    }];
  },
  async rewrites() {
    const origin = process.env.DEV_API_ORIGIN;
    return origin ? [{ source: "/api/:path*/", destination: `${origin}/api/:path*/` }] : [];
  },
};
