# REST & SSE API Specification
# REDUE SEO Inspector AI Gateway Specification v1.0 (Node.js/Express)

---

## 1. Global Specifications & Headers

### 1.1 Base URL
* `http://localhost:3000/api/v1` (Local Development)

### 1.2 Authentication Headers
* JWT 토큰 방식 또는 API Key 인증 지원 (개발 초기에는 Optional 허용)
  * `Authorization: Bearer <JWT_TOKEN>`
  * `X-REDUE-API-KEY: rse_live_xxxxxxxxxxxx`

### 1.3 Standard Error Response Standard (HTTP Status 4xx / 5xx)
모든 에러 응답은 일관된 JSON 객체 구조를 반환해야 합니다.
```json
{
  "error": true,
  "code": "INVALID_URL_FORMAT",
  "message": "유효한 HTTP/HTTPS URL 형식이 아닙니다.",
  "timestamp": "2026-07-28T12:00:00.000Z"
}