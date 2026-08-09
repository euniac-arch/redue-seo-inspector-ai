# HTTPS & SSL/TLS Audit Engine Specification

---

## 1. Overview
웹사이트의 보안 프로토콜 연결 상태, SSL/TLS 증명서 유효성, HSTS 설정 및 HTTP -> HTTPS 301 리다이렉트 체인을 정밀 검증한다.

## 2. Technical Audit Criteria

| 항목 | 검증 기준 | 판정 (Status) |
| :--- | :--- | :--- |
| **Protocol** | 요청 URL이 `https://`로 시작하는가 | `FAIL` (HTTP 사용 시) |
| **Redirect** | `http://example.com` 접근 시 `https://`로 301 Permanent Redirect 되는가 | `WARNING` (302/307 사용 시) / `FAIL` (안 됨) |
| **SSL Validity** | SSL 인증서가 유효하고 만료일이 30일 이상 남아있는가 | `PASS` / `WARNING` (< 30일) / `FAIL` (만료/오류) |
| **HSTS Header** | `Strict-Transport-Security` 응답 헤더 존재 여부 | `PASS` / `WARNING` |

## 3. Implementation Logic (Node.js)

```javascript
const https = require('https');
const http = require('http');

async function auditHttps(targetUrl) {
  const urlObj = new URL(targetUrl);
  
  // 1. SSL 인증서 만료일 및 연동 검사
  const checkSsl = new Promise((resolve) => {
    if (urlObj.protocol !== 'https:') return resolve({ pass: false, reason: 'NOT_HTTPS' });
    
    const req = https.request({ host: urlObj.hostname, port: 443, method: 'HEAD' }, (res) => {
      const cert = res.socket.getPeerCertificate();
      if (!cert || Object.keys(cert).length === 0) return resolve({ pass: false, reason: 'NO_CERT' });
      
      const validTo = new Date(cert.valid_to);
      const daysLeft = Math.floor((validTo - new Date()) / (1000 * 60 * 60 * 24));
      
      const hsts = res.headers['strict-transport-security'];
      resolve({ pass: true, daysLeft, hasHsts: !!hsts });
    });
    req.on('error', () => resolve({ pass: false, reason: 'SSL_ERROR' }));
    req.end();
  });

  return await checkSsl;
}