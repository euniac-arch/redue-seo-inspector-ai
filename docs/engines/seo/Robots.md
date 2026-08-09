---

### 📄 6. `docs/engines/seo/Robots.md`

```markdown
# Robots.txt Audit Engine Specification

---

## 1. Overview
검색엔진 및 AI 크롤러의 사이트 수집 허용 규칙(`robots.txt`)을 분석한다.

## 2. Key Check Items
1. **Accessibility**: `https://example.com/robots.txt` 응답 코드가 200 OK 인가?
2. **Sitemap Directive**: `Sitemap: https://example.com/sitemap.xml` 명시 여부.
3. **Googlebot & Major Search Disallow Check**: 주요 정적 자원(`/*.js`, `/*.css`)을 크롤링 차단하여 렌더링을 방해하고 있지 않은가?
4. **AI Crawler Permissions**: `GPTBot`, `PerplexityBot`, `ClaudeBot` 차단 여부 분석.

```javascript
const axios = require('axios');

async function auditRobotsTxt(domainUrl) {
  const robotsUrl = new URL('/robots.txt', domainUrl).href;
  try {
    const res = await axios.get(robotsUrl, { timeout: 5000 });
    const content = res.data;
    
    const hasSitemap = /sitemap:/i.test(content);
    const blocksGptBot = /User-agent:\s*GPTBot[\s\S]*?Disallow:\s*\//i.test(content);

    return {
      status: 'PASS',
      hasSitemap,
      aiCrawlerStatus: { gptBotAllowed: !blocksGptBot }
    };
  } catch (e) {
    return { status: 'WARNING', code: 'ROBOTS_NOT_FOUND', message: 'robots.txt 파일이 없거나 접근 불가능합니다.' };
  }
}

