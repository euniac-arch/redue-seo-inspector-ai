Markdown
# SEO Engine Specification (`engines/seo/`)
# REDUE SEO Inspector AI - Core Crawler & Diagnostic Engine

---

## 1. Pipeline Overview
SEO Engine은 수집(Scraping) -> 구조화 데이터 파싱(Parsing) -> 규칙 검증(Rule Audit) -> 점수 산출(Scoring)의 4단계 파이프라인으로 동작한다.

[Target URL]
│
▼
┌────────────────────────────────────────────────────────┐
│ 1. Collector (Playwright + Cheerio)                     │
│    - Render DOM & Fetch Network Artifacts              │
│    - Extract Headings, Meta, Schema, HTTP Headers      │
└────────────────────────────────────────────────────────┘
│
▼
┌────────────────────────────────────────────────────────┐
│ 2. Parsing & Validator System                          │
│    - Security & SSL Check                              │
│    - Technical Meta & Indexability                     │
│    - JSON-LD Schema.org AST Parser                     │
│    - Core Web Vitals Audit                             │
└────────────────────────────────────────────────────────┘
│
▼
┌────────────────────────────────────────────────────────┐
│ 3. Score Evaluator & Issue Mapping                     │
│    - Category Weights Calculation                      │
│    - PASS / WARNING / FAIL Verdict Determination       │
└────────────────────────────────────────────────────────┘


---

## 2. Rule Modules & Verification Criteria

### 2.1 Security & Technical Infrastructure
* **SSL / HTTPS**: Protocol Check (`https://`), Certificate Expiration, HSTS Header (`Strict-Transport-Security`).
* **Redirects**: 301 Permanent vs 302 Temporary Chain analysis.
* **Robots.txt & Sitemap**:
  * `robots.txt` Accessibility & User-Agent Rules check.
  * `sitemap.xml` response status 200, valid XML structure, and URL inclusion.
* **Canonical Tag**: Presence, Absolute URL validation, Cross-domain self-canonicality check.

### 2.2 Meta & Semantic Markup
* **Title Tag**: Length check (Optimal 30~60 chars, 300~560px), Title duplication with H1.
* **Meta Description**: Length check (Optimal 80~160 chars), Keyword density analysis.
* **Heading Tags (H1~H6)**:
  * Single `<h1>` tag enforcement.
  * No skipped heading levels (e.g., H1 -> H3 without H2).
* **OpenGraph & Twitter Cards**: `og:title`, `og:description`, `og:image`, `og:url`, `twitter:card` completeness.

### 2.3 JSON-LD Schema.org Validator
* **Support Schema Types**:
  `Organization`, `Product`, `Offer`, `FAQPage`, `BreadcrumbList`, `Article`, `NewsArticle`, `Review`, `AggregateRating`, `VideoObject`, `ImageObject`, `LocalBusiness`, `Service`.
* **Validation Standard**: Validates against Official Schema.org vocabulary specifications and Google Rich Results required/recommended field schemas.

---

## 3. Score Calculation Formula

$$Score_{Category} = \sum_{i=1}^{n} (Weight_i \times StatusScore_i)$$

Where $StatusScore$:
* `PASS` = 1.0
* `WARNING` = 0.5
* `FAIL` = 0.0

### Overall Weight Distribution
- **Security & SSL**: 15%
- **Meta & Technical SEO**: 25%
- **Schema.org Structured Data**: 20%
- **Performance & Core Web Vitals**: 20%
- **AI Visibility (GEO)**: 20%