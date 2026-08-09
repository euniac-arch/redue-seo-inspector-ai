---

### 📄 9. `docs/engines/seo/AIVisibility.md`

```markdown
# AI Visibility (GEO - Generative Engine Optimization) Audit Engine

---

## 1. Overview
ChatGPT, Perplexity, Claude, Gemini 등 생성형 AI 검색엔진에서 브랜드 및 URL이 답변의 참고 출처(Citation)로 인용될 가능성을 점수화한다.

## 2. Scoring Metric Weights (Total 100 Points)

$$GEO\_Score = (S_{Schema} \times 0.3) + (S_{Entity} \times 0.2) + (S_{QA\_Ratio} \times 0.2) + (S_{AI\_Bot} \times 0.3)$$

1. **Structured Data ($S_{Schema}$)**: JSON-LD 구조화 데이터의 밀도 및 완성도 (30점)
2. **Entity Brand Clarity ($S_{Entity}$)**: `<meta name="author">`, Organization Schema, 브랜드명 명확성 (20점)
3. **Q&A / Citation Content ($S_{QA\_Ratio}$)**: H2/H3 태그 기반의 질문-답변 구조화 패턴 비율 (20점)
4. **AI Bot Crawler Allowance ($S_{AI\_Bot}$)**: `robots.txt` 내 `GPTBot`, `PerplexityBot`, `ClaudeBot` 허용 상태 (30점)

```javascript
function calculateAIVisibilityScore(seoResult) {
  let score = 0;
  
  if (seoResult.schema.status === 'PASS') score += 30;
  if (seoResult.robots.aiCrawlerStatus.gptBotAllowed) score += 30;
  if (seoResult.meta.hasAuthorAndPublisher) score += 20;
  if (seoResult.content.hasFaqPattern) score += 20;

  return {
    score,
    grade: score >= 80 ? 'EXCELLENT' : score >= 50 ? 'MODERATE' : 'POOR'
  };
}