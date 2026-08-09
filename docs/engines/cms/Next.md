---

### 📄 5. `docs/engines/cms/Next.md`

```markdown
# Next.js (App Router / Pages Router) SEO Code Injection Engine

---

## 1. Overview
Next.js 13+ App Router의 `export const metadata` 객체 생성 알고리즘 및 `next/script` 기반 JSON-LD 주입 컴포넌트를 출력한다.

## 2. Next.js App Router Metadata Generator

```javascript
function generateNextJsSnippet(issueCode, data) {
  return `// Next.js App Router (app/layout.tsx or app/page.tsx)
import type { Metadata } from 'next';
import Script from 'next/script';

export const metadata: Metadata = {
  title: '${data.title}',
  description: '${data.description}',
  alternates: {
    canonical: '${data.targetUrl}',
  },
  openGraph: {
    title: '${data.title}',
    description: '${data.description}',
    url: '${data.targetUrl}',
  }
};

export function JsonLdSchema() {
  const jsonLd = ${JSON.stringify(data.schema || {}, null, 2)};
  return (
    <Script JSON.stringify(jsonLd) __html: dangerouslySetInnerHTML="{{" id="json-ld-schema" type="application/ld+json" }}/>
  );
}`;
}