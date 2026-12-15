# SmartRUN India — SEO Performance & Measurement Framework (`SEO_PERFORMANCE_REPORT.md`)

**Baseline Lock Date:** 2026-12-15  
**Epistemic Notice:** Google Search Console (GSC), GA4 (`G-E3TVJRTKRP`), Google Merchant Center (GMC), Google Business Profile (GBP), and Google Play Console are external accounts not connected to this repository. Record verified Day-1 numbers directly from live dashboards below before comparing Phase 1/2/3 results.

---

## 1. Reporting Template (28-Day Rolling & 90-Day Comparison)

| Platform | KPI | Day-1 Baseline (Pull Live) | Day-30 Actual | Day-90 Actual | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GSC (`www.smartrun.in`)** | Non-branded Organic Clicks (28d) | *Pending GSC Export* | — | — | Exclude `smartrun` / `smart run` |
| **GSC (`www.smartrun.in`)** | Branded Organic Clicks (28d) | *Pending GSC Export* | — | — | Brand demand + Play synergy |
| **GSC Coverage** | Soft 404 Errors | *Pending GSC Export* | Target: `0` | Target: `0` | Fixed in Phase 1 (`SEO-03`) |
| **GSC Enhancements** | Valid Product & Merchant Snippets | *Pending GSC Export* | Target: `0 Invalid` | Growing | Fixed in Phase 1 (`SEO-01`, `SEO-11`) |
| **GSC (`girirajpower.in`)** | Legacy Domain Impressions | *Pending GSC Export* | Declining | Target: `0` | Pending DNS `301` redirect |
| **GA4 (`G-E3TVJRTKRP`)** | Organic Search Sessions & Purchases | *Pending GA4 Export* | — | — | Segment by Landing Page Group |
| **GMC** | Approved Active SKUs (Free Listings) | *Pending GMC Export* | 100% parity | Growing | Verify `/api/feeds/google-merchant.xml` |
| **GBP (Kasba Depot)** | Map Pack Calls, Website Clicks, Reviews | *Pending GBP Export* | — | — | Track monthly |
| **Play Console (`in.smartrun.app`)** | Store Visitors → Install CVR | *Pending Play Export* | — | — | Separate from web SEO |
| **CWV — Lab (Mobile PSI)** | LCP / TBT / CLS | *Run Live PSI Post-Deploy* | LCP ≤ 2.5s | LCP ≤ 2.5s | Always keep Lab separate from Field |
| **CWV — Field (CrUX / GSC)** | Mobile LCP / INP / CLS (% Good) | *Pending GSC CWV* | ≥ 75% Good | ≥ 85% Good | Real-user 28d rolling p75 |
