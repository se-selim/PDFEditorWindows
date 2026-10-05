export function GET() {
  const site=import.meta.env.PUBLIC_SITE_URL || 'http://localhost:4321';
  return new Response(import.meta.env.PUBLIC_INDEXABLE === 'true' ? `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /checkout/\nSitemap: ${new URL('/sitemap.xml',site).href}\n` : 'User-agent: *\nDisallow: /\n', {headers:{'Content-Type':'text/plain'}});
}
