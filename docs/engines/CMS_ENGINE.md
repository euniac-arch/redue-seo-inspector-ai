---

# 📄 `CMS_ENGINE.md`

```markdown
# CMS Engine Specification (`engines/cms/`)
# REDUE SEO Inspector AI - Multi-CMS Code Generation Engine

---

## 1. Supported CMS Frameworks & File Injection Points

| CMS / Framework | Target Files | Code Injection Target |
| :--- | :--- | :--- |
| **Cafe24** | `index.html`, `main.html` | `<head>`...`</head>` 내 상단 배치 |
| **그누보드 (Gnuboard)** | `head.php`, `tail.php` | `<?php` 스크립트 블록 및 HTML `<head>` |
| **WordPress** | `functions.php`, `header.php` | `wp_head` 액션 훅 또는 Header Template |
| **Next.js (App Router)** | `app/layout.tsx`, `page.tsx` | `export const metadata` 또는 `JSON-LD Script Component` |
| **React / SPA** | `public/index.html`, `App.js` | `react-helmet-async` / `<head>` Tag |
| **Laravel** | `resources/views/layouts/app.blade.php` | `@section('meta')` / `<head>` |

---

## 2. Generator Logic Interface (`engines/cms/generator.ts`)

```typescript
export interface CMSCodeGeneratorInput {
  issueCode: string; // e.g. "CANONICAL_MISSING", "SCHEMA_PRODUCT_MISSING"
  cmsType: 'Cafe24' | 'Gnuboard' | 'WordPress' | 'NextJS' | 'React';
  payloadData: {
    targetUrl: string;
    title?: string;
    description?: string;
    schemaObject?: Record<string, any>;
  };
}

export interface CMSCodeGeneratorOutput {
  targetFileName: string;
  injectionMethod: 'HEAD_TOP' | 'HEAD_BOTTOM' | 'BEFORE_BODY_END' | 'HOOK';
  generatedCode: string;
  explanation: string;
}
3. Generator Implementation Examples
3.1 Next.js (App Router) JSON-LD Injection
TypeScript
// Generated Code for Next.js App Router
import Script from 'next/script';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = {
    '@context': '[https://schema.org](https://schema.org)',
    '@type': 'Organization',
    'name': 'REDUE',
    'url': '[https://example.com](https://example.com)'
  };

  return (
    <html lang="ko">
      <body>
        {children}
        <Script JSON.stringify(jsonLd) __html: dangerouslySetInnerHTML="{{" id="json-ld-schema" type="application/ld+json" }}/>
      </body>
    </html>
  );
}
3.2 그누보드 (head.php) Canonical Auto Injector
PHP
<?php
// REDUE SEO Inspector AI Auto-Generated Snippet for Gnuboard head.php
$canonical_url = (isset($_SERVER['HTTPS']) &&$_SERVER['HTTPS'] === 'on' ? "https" : "http") . "://$_SERVER[HTTP_HOST]$_SERVER[REQUEST_URI]";
echo '<link rel="canonical" href="' . htmlspecialchars($canonical_url, ENT_QUOTES, 'UTF-8') . '" />' . "\n";
?>