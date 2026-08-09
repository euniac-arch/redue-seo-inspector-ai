---

### 📄 2. `docs/engines/seo/Canonical.md`

```markdown
# Canonical URL Audit Engine Specification

---

## 1. Overview
대표 URL(Canonical Tag) 지정 상태를 분석하여 중복 콘텐츠(Duplicate Content) 문제를 방지하고 표준 URL 평가를 검증한다.

## 2. Technical Audit Criteria
* **Presence**: `<link rel="canonical" href="...">` 태그가 `<head>` 내에 존재하는가?
* **Absolute URL**: 상대 경로(`href="/sub/page"`)가 아닌 프로토콜이 포함된 절대 경로인가?
* **Self-Referencing**: 현재 페이지 URL과 Canonical URL이 서로 일치하거나 명확한 의도를 갖추고 있는가?
* **Count**: Canonical 태그가 페이지에 오직 1개만 존재하는가? (2개 이상 존재 시 크롤러 무시)

## 3. Cheerio Extraction & Validation Logic

```javascript
const cheerio = require('cheerio');

function auditCanonical(html, currentUrl) {
  const $ = cheerio.load(html);
  const canonicalLinks = $('head link[rel="canonical"]');

  if (canonicalLinks.length === 0) {
    return { status: 'FAIL', code: 'CANONICAL_MISSING', message: 'Canonical 태그가 존재하지 않습니다.' };
  }

  if (canonicalLinks.length > 1) {
    return { status: 'FAIL', code: 'CANONICAL_DUPLICATED', message: 'Canonical 태그가 2개 이상 중복 존재합니다.' };
  }

  const href = canonicalLinks.attr('href')?.trim();
  
  if (!href.startsWith('http://') && !href.startsWith('https://')) {
    return { status: 'WARNING', code: 'CANONICAL_RELATIVE_PATH', message: 'Canonical 경로가 상대 경로입니다. 절대 경로 사용을 권장합니다.', href };
  }

  return { status: 'PASS', href };
}