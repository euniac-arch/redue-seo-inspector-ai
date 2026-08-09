---

### 📄 2. `docs/engines/patch/Diff.md`

```markdown
# Unified Diff Generator Specification

---

## 1. Overview
수정 전 원본 코드와 수정 후 코드를 비교하여 Git 표준 형식인 Unified Diff(`.patch` 확장자) 문자열을 생성한다.

## 2. Diff Generator using `diff` npm package

```javascript
const Diff = require('diff');

function createUnifiedDiffPatch(filename, originalCode, modifiedCode) {
  const patch = Diff.createTwoFilesPatch(
    `a/${filename}`,
    `b/${filename}`,
    originalCode,
    modifiedCode,
    'Header Original',
    'Header REDUE SEO Patched',
    { context: 3 }
  );

  return patch;
}

module.exports = { createUnifiedDiffPatch };