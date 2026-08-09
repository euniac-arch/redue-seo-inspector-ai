---

### 📄 6. `docs/engines/cms/Laravel.md`

```markdown
# Laravel Blade SEO Code Injection Engine

---

## 1. Overview
라라벨 프레임워크의 Blade 템플릿 엔진(`resources/views/layouts/app.blade.php`) 디렉티브(`@yield('meta')`, `@push('head')`) 기반 코드 주입기를 제공한다.

## 2. Blade Directive Generator

```javascript
function generateLaravelSnippet(issueCode, data) {
  return `{{-- REDUE SEO Inspector AI: Laravel Blade Snippet --}}
@push('head')
    <link rel="canonical" href="{{ url()->current() }}" />
    <script type="application/ld+json">
    {
        "@context": "[https://schema.org](https://schema.org)",
        "@type": "WebPage",
        "name": "{{ $title ?? config('app.name') }}",
        "url": "{{ url()->current() }}"
    }
    </script>
@endpush`;
}