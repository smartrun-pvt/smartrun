# SmartRUN India — Technical & Enterprise SEO Audit (`SEO_AUDIT.md`)

**Audit Date:** 2026-12-15  
**Official Domain:** `https://www.smartrun.in`  
**Legal Entity:** SmartRun Materials Pvt. Ltd.  
**Registered Office:** Kheyadah Village, Bhagabanpur, Kolkata 700150  
**Central Dispatch Depot:** Kasba Industrial Estate Phase 1, Kolkata 700107  
**Android Package:** `in.smartrun.app`  
**Canonical Parent Verticals:** `/electrical` and `/construction` (business-confirmed)

---

## 1. Phase 1 Audit Summary & Completed P0/P1 Remediation

| Audit Category | Baseline Status (Pre-Phase 1) | Phase 1 Remediation Status | Verification Evidence |
| :--- | :--- | :--- | :--- |
| **Product Review Schema (`AggregateRating`)** | **Fail (P0):** Fallback `4.8 / 32` injected on unrated SKUs (`electricalService.ts`, `supabaseService.ts`) | **Fixed** | Synthetic fallbacks set to `0`; `AggregateRating` emitted strictly when real `reviewsCount > 0`. |
| **Licensed Technicians Directory (`/technicians`)** | **Verified Real Personnel:** Business confirmed all 4 profiles (`tech-001`..`tech-004`) are real persons | **Preserved & Indexed** | Retained in dynamic `/sitemap.xml`, `public/sitemap.xml`, and SSR JSON-LD. |
| **Soft 404 Elimination** | **Fail (P0):** `app.get("*")` and missing product/tech IDs returned HTTP `200 OK` | **Fixed** | True HTTP `404` + `X-Robots-Tag: noindex, nofollow` + `<NotFoundPage />` recovery UI. |
| **Host Canonicalization & Staging NoIndex** | **Fail (P0):** No `smartrun.in` → `www.smartrun.in` `301`; no `X-Robots-Tag: noindex` on `.run.app`; `girirajpower.in` split | **Code Fixed (DNS Pending for `girirajpower.in`)** | Express middleware `301`s apex & legacy host + sets `X-Robots-Tag: noindex, nofollow` on staging/preview hosts. |
| **Alias URLs & `/login` NoIndex** | **Fail (P0):** 15+ aliases returned `200 OK`; `/login` lacked `noindex` | **Fixed** | HTTP `301` alias redirect map (incl. `/electrical-materials` → `/electrical`, `/construction-materials` → `/construction`) + `noindex` on `/login`. |
| **Heading Hierarchy (`<h1>`)** | **Fail (P0):** Zero `<h1>` on hydrated `/` and `/electrical` | **Fixed** | Added single semantic `<h1>` on `HomePage.tsx` and `ElectricalListingPage.tsx`. |
| **Internal Linking (`Footer.tsx` & CTAs)** | **Fail (P1):** Footer had 0 links + typo `"All right reserved"`; `/technicians` CTA used `<button>` | **Fixed** | Restored 15-link semantic Footer `<nav>` + fixed typo + converted `/technicians` button to `<Link>`. |
| **Breadcrumbs & Comparison Routing** | **Fail (P1):** `?cat=` mismatch vs `?subcategory=`; `ProductComparisonTable.tsx` hardcoded `/electrical/product/` | **Fixed** | Standardized `?subcategory=` breadcrumbs; routed comparison cards dynamically via `getProductCategory()`. |
| **Schema Consistency (`#organization`, `#store`, `/shipping`, `/return`)** | **Fail (P1):** Kasba coords on `700150` address; `/shipping` `49 INR` vs `0 INR`; `ReturnAtKiosk` vs `ReturnByMail` | **Fixed** | Separated `#organization` (`700150`) and `#store` (`700107`, Kasba geo); unified `0 INR` shipping & `ReturnByMail`. |
| **Hreflang, OG Image & Sitemap `lastmod`** | **Fail (P1):** Invalid `bn-IN`/`hi-IN` hreflang; `2000×2000` PNG labeled `1200×630`; daily fake `lastmod` | **Fixed** | Removed unlocalized hreflang; generated authentic `1376×768` 16:9 `/og-smartrun-banner.jpg`; real `updated_at` timestamps in dynamic sitemap & cleaned fallback `public/sitemap.xml`. |
| **Legacy Branding Scrub** | **Fail (P1):** `"Giriraj Power"` / `"Giriraj Genuine"` in `kolkataAreas.ts`, `electricalService.ts`, `supabaseService.ts` | **Code Fixed (Play Console Pending)** | Replaced legacy hub/brand strings across codebase; Play Console update queued in `ASO_STRATEGY.md`. |

## 2. Remaining Phase 2+ Architectural Priorities
1. **Indexable Category Hubs** under canonical parents `/electrical/*` and `/construction/*` (`SEO-09`).
2. **Authorized OEM Brand Landing Pages** under `/brands/*` strictly for live stocked brands (`SEO-13`).
3. **6 Kolkata & Howrah Regional Delivery Hubs** under `/delivery-areas/*` (`SEO-14`).
4. **Interactive Calculators** (Wire Gauge/Coil, Electrical Load & MCB, Cement/Putty Estimator) (`SEO-15`).
5. **Editorial Kolkata Blog** (`/blog/*`) + Product SEO URL Slugs (`SEO-16`, `SEO-17`).
6. **External Operations:** DNS/Cloudflare `301` redirect on `girirajpower.in` → `https://www.smartrun.in`, Google Play Console ASO update, Kasba GBP optimization, and live CrUX/PSI measurement.
