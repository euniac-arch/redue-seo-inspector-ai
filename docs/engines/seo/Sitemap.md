---

### 📄 7. `docs/engines/seo/Sitemap.md`

```markdown
# Sitemap.xml Audit Engine Specification

---

## 1. Overview
사이트맵 파일의 구문 정확성, XML 스키마 준수 여부 및 색인 대상을 검증한다.

## 2. Check Items
* **HTTP Status**: 200 OK.
* **Content-Type**: `application/xml` 또는 `text/xml`.
* **XML Structure**: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` 표준 태그 포함 여부.
* **URL Count**: 단일 사이트맵 내 URL 수가 50,000개를 초과하거나 용량이 50MB를 초과하지 않는지 체크.

```javascript
const { XMLParser } = require('fast-xml-parser');

async function auditSitemap(sitemapUrl) {
  try {
    const res = await axios.get(sitemapUrl, { timeout: 5000 });
    const parser = new XMLParser();
    const jsonObj = parser.parse(res.data);

    if (!jsonObj.urlset && !jsonObj.sitemapindex) {
      return { status: 'FAIL', code: 'INVALID_SITEMAP_XML', message: '유효한 XML 사이트맵 구조가 아닙니다.' };
    }

    return { status: 'PASS', type: jsonObj.urlset ? 'URLSET' : 'INDEX' };
  } catch (e) {
    return { status: 'FAIL', code: 'SITEMAP_FETCH_ERROR' };
  }
}