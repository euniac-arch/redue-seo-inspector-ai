Markdown
# Monitoring Engine Specification (`engines/monitoring/`)
# REDUE SEO Inspector AI - Scheduled Audits & Alerting Pipeline

---

## 1. Overview
Monitoring Engine은 등록된 웹사이트를 대상으로 **주기적 크롤링, 점수 변동 히스토리 추적(Timeline), 알림(Webhook/Email) 발송**을 자동 수행한다.

---

## 2. Architecture & Queue Pipeline

[BullMQ Repeatable Scheduler]
│
▼
[Trigger Audit Worker Every 7 Days]
│
▼
[SEO Engine Crawl & Scoring]
│
▼
[Calculate Delta (Score Difference: Previous vs Current)]
│
├─► [Store Health Timeline Record in PostgreSQL]
│
└─► [Score Drop / New Fail Detected?]
│
├──► [Send Slack / Discord Webhook]
├──► [Send Email Notification]
└──► [Send Telegram Bot Alert]


---

## 3. Health Timeline Data Model & Charting
* **Tracking Intervals**: 7 Days, 30 Days, 90 Days, 1 Year
* **Tracked Metrics**:
  * Overall Score
  * AI Visibility Score
  * Pass / Fail Issue Counts
  * Core Web Vitals (LCP, CLS, INP) Trend

---

## 4. Alert Webhook Payload Standard (Slack Format)

```json
{
  "text": "🚨 *[REDUE SEO Alert]* Score dropped for [https://example.com](https://example.com)",
  "attachments": [
    {
      "color": "#DC2626",
      "fields": [
        { "title": "Previous Score", "value": "88 점", "short": true },
        { "title": "Current Score", "value": "72 점 (-16)", "short": true },
        { "title": "New Issue Found", "value": "Canonical tag missing on homepage", "short": false }
      ]
    }
  ]
}