# Cafe24 Smart Design SEO Code Injection Engine

---

## 1. Overview
카페24 쇼핑몰(스마트디자인) 플랫폼의 HTML 템플릿 구조와 전용 치환코드(`{$code}`) 간섭을 고려하여 SEO 메타태그 및 JSON-LD 구조화 데이터를 안전하게 주입한다.

## 2. Target File & Injection Point
* **Target File**: `layout/basic/layout.html` 또는 `index.html` (메인/공통 레이아웃)
* **Injection Location**: `<head>` 태그 시작 직후 (`<head>` 바로 아래)

## 3. Cafe24 Specific Snippet Generator Logic

```javascript
function generateCafe24Snippet(issueCode, data) {
  switch (issueCode) {
    case 'CANONICAL_MISSING':
      return `<!-- REDUE SEO Inspector AI: Cafe24 Canonical -->
<link rel="canonical" href="https://{$Shop.getDomain}{$Shop.getRequestUri}" />`;

    case 'SCHEMA_PRODUCT_MISSING':
      return `<!-- REDUE SEO Inspector AI: Cafe24 Product Schema -->
<script type="application/ld+json">
{
  "@context": "[https://schema.org](https://schema.org)",
  "@type": "Product",
  "name": "{$product_name|escape}",
  "image": "https:{$product_big_img}",
  "description": "{$product_description|strip_tags|escape}",
  "offers": {
    "@type": "Offer",
    "priceCurrency": "KRW",
    "price": "{$product_price}",
    "availability": "[https://schema.org/InStock](https://schema.org/InStock)"
  }
}
</script>`;

    default:
      return '';
  }
}