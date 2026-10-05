import {features,guides} from '../content/pages.js';
export function GET(){
  const site=import.meta.env.PUBLIC_SITE_URL || 'http://localhost:4321';
  const paths=['/','/windows/','/pricing/','/download/','/guides/','/support/','/privacy/','/terms/','/changelog/',...features.map(x=>`/features/${x.slug}/`),...guides.map(x=>`/guides/${x.slug}/`)];
  const escape=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(path=>`<url><loc>${escape(new URL(path,site).href)}</loc></url>`).join('')}</urlset>`,{headers:{'Content-Type':'application/xml'}});
}
