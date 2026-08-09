---

### 📄 5. `docs/engines/seo/Meta.md`

```markdown
# Meta Title, Description & Heading Structure Audit Engine

---

## 1. Overview
페이지의 가장 기본적이면서 유기적인 SEO 요소인 `<title>`, `<meta name="description">`, Heading 태그 계층구조(`<h1>`~`<h6>`)를 검사한다.

## 2. Detailed Verification Rules

Title Tag Length Range: 30 ~ 60 Chars (Pixel Width: 300px ~ 560px)
Description Length Range: 80 ~ 160 Chars
Heading 1 Rule: Exactly ONE  tag must exist per page.


## 3. Cheerio Audit Script

```javascript
function auditMetaAndHeadings(html) {
  const $ = cheerio.load(html);
  
  const title = $('title').text().trim();
  const description = $('meta[name="description"]').attr('content')?.trim() || '';
  const h1Count = $('h1').length;

  const issues = [];

  if (!title) issues.push({ code: 'TITLE_MISSING', severity: 'FAIL' });
  else if (title.length < 10 || title.length > 70) issues.push({ code: 'TITLE_LENGTH_SUBOPTIMAL', severity: 'WARNING', length: title.length });

  if (!description) issues.push({ code: 'META_DESC_MISSING', severity: 'FAIL' });
  else if (description.length < 50 || description.length > 170) issues.push({ code: 'META_DESC_LENGTH_SUBOPTIMAL', severity: 'WARNING', length: description.length });

  if (h1Count === 0) issues.push({ code: 'H1_MISSING', severity: 'FAIL' });
  else if (h1Count > 1) issues.push({ code: 'H1_MULTIPLE', severity: 'WARNING', count: h1Count });

  return issues;
}
