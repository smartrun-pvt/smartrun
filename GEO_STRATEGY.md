# SmartRUN India — Generative Engine Optimization Strategy (`GEO_STRATEGY.md`)

**Last Updated:** 2026-12-15  
**Target AI Answer Engines:** Google AI Overviews, Google Gemini, ChatGPT Search, Perplexity, Claude Web Search

---

## 1. Existing Enterprise GEO Assets Verified
- `/llms.txt` — Structured LLM context summary
- `/.well-known/ard.json` + HTTP `Link:` discovery headers
- `Accept: text/markdown` SSR negotiation in `server.ts`
- `/api/ai/openapi.json` — Public read-only catalog OpenAPI 3.1 spec
- Semantic `<main id="ssr-seo-shell">` + 23 unified FAQs (`src/data/faqData.ts`)

## 2. Phase 1 GEO Fixes Completed
- Eliminated conflicting operational facts in structured data: `/shipping` now matches `fee-settings.json` (`0 INR`), `/return` now matches Product `ReturnByMail`, `#organization` (`700150`) is separated from `#store` (`700107`, Kasba geo).
- Eliminated synthetic `4.8 / 32` unrated product ratings so AI models never cite fabricated ratings.
- Scrubbed legacy `"Giriraj Power"` / `"Giriraj Genuine"` fallbacks from catalog & Kolkata delivery utilities.

## 3. Phase 2+ GEO Citation Strategy
1. **Entity Consolidation:** Deploy `301` redirect on legacy `girirajpower.in` → `https://www.smartrun.in` and update Play Store developer metadata so all knowledge graphs resolve to `SmartRun Materials Pvt. Ltd.`.
2. **Citation-Ready Answer Blocks:** Add 40–60 word direct-answer summaries and IS-standard specification tables (e.g., IS 694 wire gauge ampacity, OPC 53 vs PPC cement strength, Kolkata PIN coverage) on Category, Brand, Calculator, and Blog pages.
3. **Keep Discovery Files Synced:** Register new Phase 2 `/electrical/*`, `/construction/*`, `/brands/*`, `/calculators/*`, and `/blog/*` routes inside `public/llms.txt` and `public/.well-known/ard.json`.
4. **Monthly Prompt Audit:** Test 15 Kolkata commercial & technical prompts across Gemini, AI Overviews, ChatGPT Search, and Perplexity to measure citation share vs. `smartstructure.co.in`.
