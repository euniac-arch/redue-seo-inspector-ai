---

### 📄 2. `docs/engines/cms/Gnuboard.md`

```markdown
# Gnuboard (그누보드 5/6) SEO Code Injection Engine

---

## 1. Overview
국내 오픈소스 CMS인 그누보드5/6의 PHP 구조(`head.php`, `tail.php`)에 맞춰 변수 중복을 피하고, Canonical 및 OpenGraph, JSON-LD 스크립트를 주입한다.

## 2. Target File & Injection Point
* **Target File**: `theme/your_theme/head.php` 또는 `head.sub.php`
* **Injection Location**: `<?php` 설정 스크립트 상단 또는 `</head>` 직전

## 3. Gnuboard PHP Snippet Generator

```javascript
function generateGnuboardSnippet(issueCode, data) {
  switch (issueCode) {
    case 'CANONICAL_MISSING':
      return `<?php
// REDUE SEO Inspector AI: Gnuboard Canonical Tag Fix
$redue_canonical_url = (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] === 'on' ? "https" : "http") . "://$_SERVER[HTTP_HOST]$_SERVER[REQUEST_URI]";
echo '<link rel="canonical" href="' . htmlspecialchars($redue_canonical_url, ENT_QUOTES, 'UTF-8') . '" />' . "\n";
?>`;

    case 'SCHEMA_ORGANIZATION_MISSING':
      return `<?php
// REDUE SEO Inspector AI: Gnuboard Organization Schema
$redue_org_schema = [
    "@context" => "[https://schema.org](https://schema.org)",
    "@type" => "Organization",
    "name" => defined('G5_TITLE') ? G5_TITLE : 'REDUE',
    "url" => G5_URL
];
echo '<script type="application/ld+json">' . json_encode($redue_org_schema, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . '</script>' . "\n";
?>`;

    default:
      return '';
  }
}