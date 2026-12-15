# SmartRUN SEO Bug & Regression Guardrail Log (`SEO_BUG_LOG.md`)

Check this log before modifying any route, schema, service mapper, or SSR handler.

---

- `[x] SEO-BUG-001 (Regression of BUG-SEO-003):` Synthetic `4.8 / 32` and `4.8 / 50` product ratings emitted in JSON-LD `AggregateRating`.
  - **Root Cause:** `electricalService.ts` and `supabaseService.ts` defaulted missing DB ratings to `4.8` and counts to `32`/`50`, bypassing the `reviewsCount > 0` guard in `ProductDetailPage.tsx`.
  - **Permanent Guardrail:** Product mappers MUST default missing ratings/review counts to `0`. Never invent synthetic ratings in services, UI, or JSON-LD.

- `[x] SEO-BUG-002 (Regression of BUG-SEO-004):` Zero `<h1>` elements in hydrated DOM on `/` and `/electrical`.
  - **Root Cause:** `HomePage.tsx` used `<h2>` across all sections; `ElectricalListingPage.tsx` omitted a page-level `<h1>`.
  - **Permanent Guardrail:** Every indexable public page MUST render exactly one visible semantic `<h1>` after hydration.

- `[x] SEO-BUG-003:` Soft 404s (`200 OK`) on invalid URLs and non-existent product/technician IDs + `200 OK` on 20+ alias routes.
  - **Root Cause:** `server.ts` catch-all returned `200 OK` + `index.html`, `App.tsx` redirected `*` to `/`, and `CANONICAL_ALIAS_MAP` only rewrote `<link rel="canonical">` without issuing HTTP `301`.
  - **Permanent Guardrail:** All aliases in `src/utils/seoRoutingPolicy.ts` MUST return HTTP `301`; unknown paths and missing product/technician IDs (when catalog is loaded) MUST return HTTP `404` + `X-Robots-Tag: noindex, nofollow` + `<NotFoundPage />`.

- `[x] SEO-BUG-004:` Hydrated `Footer.tsx` rendered zero internal links, stranding 15 core pages after `#root` hydration.
  - **Root Cause:** `Footer.tsx` was previously reduced to a copyright line only (which also had typo `"All right reserved."`).
  - **Permanent Guardrail:** Keep a clean, semantic `<nav>` with `<Link>` elements in `Footer.tsx` so rendered internal link equity matches SSR shell links.

- `[x] SEO-BUG-005:` Broken breadcrumb `?cat=` parameter mismatch and hardcoded `/electrical/product/` link in `ProductComparisonTable.tsx`.
  - **Root Cause:** Listing pages read `?subcategory=` while breadcrumbs emitted `?cat=`; comparison table ignored `getProductCategory()`.
  - **Permanent Guardrail:** Always use `?subcategory=` (or canonical nested category paths in Phase 2) and resolve product URLs via `getProductCategory()`.

- `[x] SEO-BUG-006:` Schema & meta contradictions (`49 INR` vs `0 INR`, `ReturnAtKiosk` vs `ReturnByMail`, Kasba geo on `700150` address, invalid `bn-IN`/`hi-IN` hreflang, `2000×2000` OG image labeled `1200×630`, daily fabricated sitemap `lastmod`).
  - **Root Cause:** Unsynchronized hardcoded literals across `index.html`, `seoHelper.ts`, and `SEOHead.tsx`.
  - **Permanent Guardrail:** Keep `#organization` (`700150`) separate from `#store` (`700107` Kasba geo), derive shipping from `fee-settings.json`, never emit unlocalized `hreflang`, declare true image dimensions, and emit real `updated_at` dates in `/sitemap.xml`.
