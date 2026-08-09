---

### 📄 4. `docs/engines/seo/OpenGraph.md`

```markdown
# OpenGraph & Twitter Cards Audit Engine

---

## 1. Overview
카카오톡, 페이스북, 트위터, 슬랙 등 소셜 미디어 플랫폼 공유 시 렌더링되는 시각적 메타 스니펫 데이터를 검증한다.

## 2. Target Meta Tags
* **OpenGraph**: `og:title`, `og:description`, `og:image`, `og:url`, `og:type`, `og:site_name`
* **Twitter Card**: `twitter:card` (summary_large_image), `twitter:title`, `twitter:description`, `twitter:image`

## 3. Image Validation Requirements
* `og:image` URL 권장 해상도: Minimum **1200 x 630 px** (Aspect ratio 1.91:1)
* 절대 경로 Protocol(`https://`)을 사용하는지 필수 확인.

```javascript
function auditOpenGraph(html) {
  const $ = cheerio.load(html);
  const ogData = {
    title: $('meta[property="og:title"]').attr('content'),
    description: $('meta[property="og:description"]').attr('content'),
    image: $('meta[property="og:image"]').attr('content'),
    url: $('meta[property="og:url"]').attr('content')
  };

  const missing = [];
  if (!ogData.title) missing.push('og:title');
  if (!ogData.description) missing.push('og:description');
  if (!ogData.image) missing.push('og:image');

  if (missing.length > 0) {
    return { status: 'WARNING', code: 'OG_INCOMPLETE', missing };
  }
  return { status: 'PASS', ogData };
}