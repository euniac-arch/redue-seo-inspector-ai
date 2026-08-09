---

### 📄 4. `docs/engines/cms/React.md`

```markdown
# React SPA (Client-Side) SEO Code Injection Engine

---

## 1. Overview
React 단일 페이지 애플리케이션(SPA)에서 동적 메타태그 관리 도구인 `react-helmet-async` 연동 코드 또는 `public/index.html` 정적 주입 스니펫을 생성한다.

## 2. Snippet Generator

```javascript
function generateReactSnippet(issueCode, data) {
  if (data.useHelmet) {
    return `// React Helmet Async Component Example
import { Helmet } from 'react-helmet-async';

export function SEOHead() {
  return (
    <Helmet>
      <title>${data.title || 'Page Title'}</title>
      <link rel="canonical" href="${data.url}" />
      <script type="application/ld+json">
        {\`${JSON.stringify(data.schema || {})}\`}
      </script>
    </Helmet>
  );
}`;
  }

  // public/index.html Fallback
  return `<!-- Public/index.html Head Snippet -->
<link rel="canonical" href="${data.url}" />`;
}