export default {
  devIndicators: false,
  experimental: { proxyTimeout: 180000, proxyClientMaxBodySize: 32 * 1024 * 1024 + 128 },
  async rewrites() {
    return [{ source: '/api/pdf/:path*', destination: 'http://127.0.0.1:8000/api/pdf/:path*' }]
  },
}
