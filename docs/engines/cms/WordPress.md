---

### 📄 3. `docs/engines/cms/WordPress.md`

```markdown
# WordPress SEO Code Injection Engine

---

## 1. Overview
워드프레스 테마 파일을 직접 수정하지 않고, `functions.php`에 액션 훅(`wp_head`) 스니펫을 안전하게 코딩하여 주입하거나 테마 템플릿에 출력한다.

## 2. Target File & Injection Point
* **Target File**: `wp-content/themes/{active-theme}/functions.php`
* **Injection Location**: 파일 맨 끝 (`?>` 태그 직전 또는 맨 마지막 줄)

## 3. WordPress Hooks Generator

```javascript
function generateWordPressSnippet(issueCode, data) {
  return `<?php
// REDUE SEO Inspector AI: WordPress Fix Snippet
add_action('wp_head', 'redue_inject_seo_meta', 1);
function redue_inject_seo_meta() {
    if (is_singular()) {
        $canonical_url = get_permalink();
        echo '<link rel="canonical" href="' . esc_url($canonical_url) . '" />' . "\n";
    }
}
`;
}