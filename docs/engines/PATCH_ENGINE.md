PHP
<?php
// REDUE SEO Inspector AI Auto-Generated Snippet for Gnuboard head.php
$canonical_url = (isset($_SERVER['HTTPS']) &&$_SERVER['HTTPS'] === 'on' ? "https" : "http") . "://$_SERVER[HTTP_HOST]$_SERVER[REQUEST_URI]";
echo '<link rel="canonical" href="' . htmlspecialchars($canonical_url, ENT_QUOTES, 'UTF-8') . '" />' . "\n";
?>

---

# 📄 `PATCH_ENGINE.md`

```markdown
# Patch Engine Specification (`engines/patch/`)
# REDUE SEO Inspector AI - Source Code Patch & Git Diff System

---

## 1. Patch Generation Pipeline

사용자가 기존 소스 파일(`head.php`, `layout.tsx` 등)을 업로드하면, AI 및 AST(Abstract Syntax Tree) 파서가 이를 분석하여 **1) 자동 수정본 생성**, **2) Unified Diff 파싱**, **3) `.patch` 파일 내보내기**를 실행한다.

[Uploaded Original File] ──► [AST Parser / Regex] ──► [Inject SEO Snippet] ──► [Modified File]
│
▼
[Downloadable .patch File] ◄── [Git Unified Diff Generator] ◄──────────────────────┘


---

## 2. Unified Diff Standard Specification

생성된 `.patch` 파일은 표준 Git CLI 및 GitHub PR 서비스와 100% 호환된다.

### Example Patch Output (`seo_fix_head.patch`)
```diff
--- head.php	2026-03-30 10:00:00.000000000 +0900
+++ head.php	2026-03-30 10:05:00.000000000 +0900
@@ -12,6 +12,12 @@
 <meta name="viewport" content="width=device-width, initial-scale=1.0">
 <title><?php echo $g5['title']; ?></title>
 
+<!-- REDUE SEO Inspector AI Auto-Fix Start -->
+<link rel="canonical" href="<?php echo G5_URL; ?>" />
+<script type="application/ld+json">
+{"@context":"[https://schema.org](https://schema.org)","@type":"WebSite","name":"REDUE"}
+</script>
+<!-- REDUE SEO Inspector AI Auto-Fix End -->
+
 <link rel="stylesheet" href="<?php echo G5_THEME_CSS_URL; ?>/default.css">
3. Apply Patch CLI Command Guide
웹 개발자는 다운로드받은 패치를 프로젝트 터미널에서 즉시 적용할 수 있다.

Bash
# Validate Patch
git apply --check seo_fix_head.patch

# Apply Patch
git apply seo_fix_head.patch

# Commit Patched Changes
git commit -m "fix(seo): apply REDUE AI automated SEO patches"