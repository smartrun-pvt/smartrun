import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateAliasRedirect,
  evaluateHostSeoPolicy,
  isKnownAppRoute,
  isPrivateNoIndexRoute,
  sanitizeRelativePath
} from './seoRoutingPolicy';
import {
  DEFAULT_OG_BANNER_URL,
  STATIC_SEO_LASTMOD,
  generateDynamicSitemap,
  getRouteSeoConfig,
  injectSeoMetadata
} from './seoHelper';
import { checkKolkataDeliveryService } from '../data/kolkataAreas';
import { DEMO_TECHNICIANS } from '../data/demoTechnicians';

test('evaluateHostSeoPolicy redirects apex smartrun.in and legacy girirajpower.in to www.smartrun.in with 301', () => {
  const apex = evaluateHostSeoPolicy('smartrun.in', '/electrical?subcategory=Switches');
  assert.equal(apex.action, 'redirect');
  assert.equal(apex.status, 301);
  assert.equal(apex.location, 'https://www.smartrun.in/electrical?subcategory=Switches');

  const legacy = evaluateHostSeoPolicy('girirajpower.in', '/');
  assert.equal(legacy.action, 'redirect');
  assert.equal(legacy.status, 301);
  assert.equal(legacy.location, 'https://www.smartrun.in/');

  // Prevent protocol-relative open redirect attacks
  assert.equal(sanitizeRelativePath('//evil.com/phish'), '/evil.com/phish');
  const openRedirectAttempt = evaluateHostSeoPolicy('smartrun.in', '//evil.com/phish');
  assert.equal(openRedirectAttempt.location, 'https://www.smartrun.in/evil.com/phish');
});

test('evaluateHostSeoPolicy emits noindex on Cloud Run and preview hosts, allows www.smartrun.in and localhost', () => {
  const preview = evaluateHostSeoPolicy('ais-dev-abc.asia-east1.run.app', '/');
  assert.equal(preview.action, 'noindex');
  assert.equal(preview.xRobotsTag, 'noindex, nofollow');

  assert.equal(evaluateHostSeoPolicy('www.smartrun.in', '/').action, 'allow');
  assert.equal(evaluateHostSeoPolicy('localhost:3000', '/').action, 'allow');
});

test('evaluateAliasRedirect issues 301 for canonical aliases including /electrical-materials and /construction-materials', () => {
  const faq = evaluateAliasRedirect('/faq', '?ref=nav');
  assert.deepEqual(faq, { redirect: true, status: 301, location: '/faqs?ref=nav' });

  const elec = evaluateAliasRedirect('/electrical-materials', '');
  assert.deepEqual(elec, { redirect: true, status: 301, location: '/electrical' });

  const cons = evaluateAliasRedirect('/construction-materials', '');
  assert.deepEqual(cons, { redirect: true, status: 301, location: '/construction' });

  assert.equal(evaluateAliasRedirect('/electrical', '').redirect, false);
});

test('isKnownAppRoute and isPrivateNoIndexRoute distinguish real SPA routes from unknown 404 paths', () => {
  assert.equal(isKnownAppRoute('/'), true);
  assert.equal(isKnownAppRoute('/electrical'), true);
  assert.equal(isKnownAppRoute('/construction'), true);
  assert.equal(isKnownAppRoute('/electrical/product/p1'), true);
  assert.equal(isKnownAppRoute('/technicians/tech-001'), true);
  assert.equal(isKnownAppRoute('/login'), true);
  assert.equal(isKnownAppRoute('/this-route-does-not-exist-xyz'), false);

  assert.equal(isPrivateNoIndexRoute('/login'), true);
  assert.equal(isPrivateNoIndexRoute('/cart'), true);
  assert.equal(isPrivateNoIndexRoute('/orders'), true);
  assert.equal(isPrivateNoIndexRoute('/electrical'), false);
});

test('seoHelper enforces Organization vs Kasba Depot separation, 0 INR shipping, ReturnByMail, and ?subcategory= breadcrumbs', () => {
  const homeSeo = getRouteSeoConfig('/');
  const homeGraph = (homeSeo.structuredData as any)['@graph'];
  const orgNode = homeGraph.find((n: any) => n['@id'] === 'https://www.smartrun.in/#organization');
  const storeNode = homeGraph.find((n: any) => n['@id'] === 'https://www.smartrun.in/#store');
  assert.ok(orgNode, 'Organization node should exist');
  assert.equal(orgNode.address.postalCode, '700150');
  assert.equal(orgNode.geo, undefined, 'Registered Office should not carry Kasba depot geo coords');
  assert.ok(storeNode, 'LocalBusiness #store node should exist');
  assert.equal(storeNode.address.postalCode, '700107');
  assert.equal(storeNode.geo.latitude, 22.5145);

  const shipSeo = getRouteSeoConfig('/shipping', null, null, undefined, { shippingRate: 0 });
  const shipPage = (shipSeo.structuredData as any)['@graph'].find((n: any) => n['@type'] === 'WebPage');
  assert.equal(shipPage.mainEntity.shippingRate.value, '0');

  const retSeo = getRouteSeoConfig('/return');
  const retPage = (retSeo.structuredData as any)['@graph'].find((n: any) => n['@type'] === 'WebPage');
  assert.equal(retPage.mainEntity.returnMethod, 'https://schema.org/ReturnByMail');

  const prodSeo = getRouteSeoConfig('/electrical/product/p-test', {
    id: 'p-test',
    name: 'Polycab 1.5 sq mm FR Wire',
    brand: 'Polycab',
    category: 'electrical',
    subCategory: 'Wires & Cables',
    price: 1550
  });
  const prodGraph = (prodSeo.structuredData as any)['@graph'];
  const breadcrumb = prodGraph.find((n: any) => n['@type'] === 'BreadcrumbList');
  const subCatCrumb = breadcrumb.itemListElement.find((i: any) => i.position === 3);
  assert.ok(subCatCrumb.item.includes('?subcategory='), 'Breadcrumb must use ?subcategory= instead of ?cat=');
  assert.ok(!subCatCrumb.item.includes('?cat='), 'Breadcrumb must not emit broken ?cat= param');

  const prodNode = prodGraph.find((n: any) => n['@type'] === 'Product');
  assert.equal(prodNode.aggregateRating, undefined, 'Unrated product must not emit fabricated aggregateRating');
});

test('injectSeoMetadata strips invalid bn-IN/hi-IN hreflang and injects noindex when requested', () => {
  const sampleHtml = `<!doctype html><html><head>
    <title>Old</title>
    <meta name="robots" content="index, follow" />
    <meta name="googlebot" content="index, follow" />
    <link rel="canonical" href="https://www.smartrun.in/" />
    <link rel="alternate" hreflang="en-IN" href="https://www.smartrun.in/" />
    <link rel="alternate" hreflang="bn-IN" href="https://www.smartrun.in/" />
    <link rel="alternate" hreflang="hi-IN" href="https://www.smartrun.in/" />
    <link rel="alternate" hreflang="x-default" href="https://www.smartrun.in/" />
  </head><body><div id="root"></div></body></html>`;

  const rendered = injectSeoMetadata(sampleHtml, '/electrical', null, null, [], { noIndex: true });
  assert.ok(!rendered.includes('hreflang="bn-IN"'));
  assert.ok(!rendered.includes('hreflang="hi-IN"'));
  assert.ok(rendered.includes('content="noindex, nofollow"'));
});

test('generateDynamicSitemap preserves verified real technicians and uses real timestamps instead of synthetic daily dates', () => {
  const xml = generateDynamicSitemap(
    [
      {
        id: 'sku-real-1',
        name: 'RR Kabel 2.5 sq mm Wire',
        category: 'electrical',
        price: 2200,
        updated_at: '2026-11-20T10:00:00Z'
      }
    ],
    DEMO_TECHNICIANS as any
  );
  assert.ok(xml.includes('https://www.smartrun.in/technicians/tech-001'), 'Verified real technician must be in sitemap');
  assert.ok(xml.includes(`<lastmod>${STATIC_SEO_LASTMOD}</lastmod>`));
  assert.ok(xml.includes('<lastmod>2026-11-20</lastmod>'), 'Product should emit real updated_at date');
  assert.ok(DEFAULT_OG_BANNER_URL.endsWith('/og-smartrun-banner.jpg'));
});

test('kolkataAreas contains zero legacy Giriraj Power branding leak', () => {
  const result = checkKolkataDeliveryService('700107');
  assert.equal(result.isServiceable, true);
  assert.ok(!result.hub.toLowerCase().includes('giriraj'), `Unexpected legacy hub string: ${result.hub}`);
});
