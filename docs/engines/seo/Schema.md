---

### 📄 3. `docs/engines/seo/Schema.md`

```markdown
# JSON-LD Schema.org Structured Data Audit Engine

---

## 1. Overview
Google Rich Results 및 AI 검색엔진(GEO)이 시맨틱하게 구성을 이해할 수 있는 `application/ld+json` 마크업 데이터를 검증한다.

## 2. Core Supported Schema Types & Required Fields
1. **Organization**: `name`, `url`, `logo`, `contactPoint`
2. **Product**: `name`, `image`, `description`, `offers` (price, priceCurrency)
3. **FAQPage**: `mainEntity` (Question -> acceptedAnswer)
4. **BreadcrumbList**: `itemListElement` (position, name, item)
5. **Article / NewsArticle**: `headline`, `image`, `datePublished`, `author`

## 3. Parsing & JSON Schema Verification Logic

```javascript
function auditSchemaJsonLd(html) {
  const $ = cheerio.load(html);
  const scripts = $('script[type="application/ld+json"]');
  const schemas = [];

  scripts.each((_, el) => {
    try {
      const json = JSON.parse($(el).html());
      if (Array.isArray(json)) {
        schemas.push(...json);
      } else {
        schemas.push(json);
      }
    } catch (e) {
      // Syntax error in JSON-LD
    }
  });

  if (schemas.length === 0) {
    return { status: 'FAIL', code: 'SCHEMA_MISSING', message: 'JSON-LD 구조화 데이터가 전혀 정의되어 있지 않습니다.' };
  }

  return { status: 'PASS', count: schemas.length, types: schemas.map(s => s['@type']) };
}