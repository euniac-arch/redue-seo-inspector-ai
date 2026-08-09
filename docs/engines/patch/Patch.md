### 📄 1. `docs/engines/patch/Patch.md`

```markdown
# Automated File Patch & AST Injection Engine

---

## 1. Overview
사용자가 업로드한 기존 원본 파일(`head.php`, `layout.html`, `index.html` 등)을 해석하여 지정된 닫는 태그(`</head>`) 직전이나 지정 라인에 SEO 스니펫을 안전하게 주입 후 다운로드용 수정본을 만든다.

## 2. File Injection Service (`src/engines/patchGenerator.js`)

```javascript
const fs = require('fs');
const path = require('path');

function injectSeoToHtmlFile(fileContent, seoSnippet) {
  // </head> 태그 탐색 후 상단 주입
  const headEndRegex = /<\/head>/i;
  
  if (headEndRegex.test(fileContent)) {
    return fileContent.replace(headEndRegex, `\n<!-- REDUE AI Start -->\n${seoSnippet}\n<!-- REDUE AI End -->\n</head>`);
  }

  // </head>가 없는 경우 파일 맨 마지막에 추가
  return `${fileContent}\n\n<!-- REDUE AI Start -->\n${seoSnippet}\n<!-- REDUE AI End -->`;
}