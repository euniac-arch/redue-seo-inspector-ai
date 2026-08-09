/**
 * 범용 동적 SEO / GEO / Schema 마스터 주입 블록
 * ---------------------------------------------------------------------------
 * CMS 언어(PHP / HTML+Smarty / TSX / WordPress 훅)에 맞춘 최적화 마스터 블록.
 *
 * 포함 기능:
 *  1) 동적 메타 매핑 — URL/게시판/글/상품 파라미터 추적
 *  2) 페이지 유형별 Schema 분기 — WebPage/Article/Product/LocalBusiness 등
 *  3) 통합 @graph JSON-LD — WebSite + Organization + WebPage + Breadcrumb + ItemList
 */

function escapeForPhp(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapeForJs(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, ' ');
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

/**
 * Gnuboard / 일반 PHP — 서브페이지·게시판(bo_table, wr_id)·상품 연동 마스터 블록
 * head.sub.php / head.php / header.php 에 1회 주입하면 전 페이지 <head> 커버
 */
function buildUniversalPhpMasterBlock(data = {}) {
  const title = escapeForPhp(data.title || '');
  const desc = escapeForPhp(data.description || '');
  const brandHint = escapeForPhp(data.siteName || '');
  const orgType = escapeForPhp(data.orgSchemaType || 'Organization'); // MedicalOrganization | LocalBusiness | Organization

  return `<?php
/**
 * REDUE SEO/GEO/Schema Universal Master Block
 * — 서브페이지 · 게시판(bo_table/wr_id) · 상품 상세 일괄 커버
 * — 중복 방지: REDUE_SEO_MASTER_INJECTED
 */
if (!defined('REDUE_SEO_MASTER_INJECTED')) {
    define('REDUE_SEO_MASTER_INJECTED', true);

    $redue_https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['SERVER_PORT']) && (string)$_SERVER['SERVER_PORT'] === '443')
        || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');
    $redue_host = isset($_SERVER['HTTP_HOST']) ? $_SERVER['HTTP_HOST'] : 'localhost';
    $redue_origin = ($redue_https ? 'https' : 'http') . '://' . $redue_host;
    $redue_brand = '${brandHint}' !== '' ? '${brandHint}' : preg_replace('/:\\d+$/', '', $redue_host);
    $redue_path = isset($_SERVER['REQUEST_URI']) ? preg_replace('/[?#].*/', '', $_SERVER['REQUEST_URI']) : '/';
    if ($redue_path === '' || $redue_path[0] !== '/') $redue_path = '/' . $redue_path;
    $redue_qs = isset($_SERVER['QUERY_STRING']) ? $_SERVER['QUERY_STRING'] : '';
    parse_str($redue_qs, $redue_q);
    $redue_canonical = rtrim($redue_origin, '/') . ($redue_path === '/' ? '/' : $redue_path);

    // —— 동적 파라미터: 그누보드 게시판/글 · 영카트 상품 · 서브페이지 ——
    $redue_bo = isset($bo_table) ? $bo_table : (isset($redue_q['bo_table']) ? $redue_q['bo_table'] : '');
    $redue_wr = isset($wr_id) ? $wr_id : (isset($redue_q['wr_id']) ? $redue_q['wr_id'] : '');
    $redue_it = isset($it_id) ? $it_id : (isset($redue_q['it_id']) ? $redue_q['it_id'] : '');
    $redue_page = isset($redue_q['page']) ? $redue_q['page'] : '';

    $redue_title = '';
    $redue_desc = '';
    $redue_keywords = $redue_brand;
    $redue_og_type = 'website';
    $redue_page_type = 'WebPage';

    if ($redue_wr !== '' && $redue_bo !== '') {
        // 게시물 상세
        $redue_page_type = 'Article';
        $redue_og_type = 'article';
        if (isset($view) && is_array($view)) {
            $redue_title = isset($view['wr_subject']) ? trim(strip_tags($view['wr_subject'])) : '';
            $redue_desc = isset($view['wr_content']) ? trim(preg_replace('/\\s+/', ' ', strip_tags($view['wr_content']))) : '';
        } elseif (isset($write) && is_array($write)) {
            $redue_title = isset($write['wr_subject']) ? trim(strip_tags($write['wr_subject'])) : '';
            $redue_desc = isset($write['wr_content']) ? trim(preg_replace('/\\s+/', ' ', strip_tags($write['wr_content']))) : '';
        }
        if ($redue_title === '' && isset($g5['title'])) $redue_title = trim(strip_tags($g5['title']));
        if ($redue_title === '') $redue_title = $redue_brand . ' — ' . $redue_bo . ' #' . $redue_wr;
        if ($redue_desc === '') $redue_desc = $redue_title . ' | ' . $redue_brand . ' 게시판 상세 콘텐츠입니다.';
        $redue_keywords = $redue_brand . ', ' . $redue_bo . ', 게시글';
        if (strlen($redue_desc) > 160) $redue_desc = mb_substr($redue_desc, 0, 157, 'UTF-8') . '...';
    } elseif ($redue_it !== '') {
        // 상품 상세
        $redue_page_type = 'Product';
        $redue_og_type = 'product';
        if (isset($it) && is_array($it)) {
            $redue_title = isset($it['it_name']) ? trim(strip_tags($it['it_name'])) : '';
            $redue_desc = isset($it['it_basic']) ? trim(strip_tags($it['it_basic'])) : '';
        }
        if ($redue_title === '') $redue_title = $redue_brand . ' 상품 ' . $redue_it;
        if ($redue_desc === '') $redue_desc = $redue_title . ' 상품 상세 정보 — ' . $redue_brand;
        $redue_keywords = $redue_brand . ', 상품, ' . $redue_it;
    } elseif ($redue_bo !== '') {
        // 게시판 목록
        $redue_page_type = 'CollectionPage';
        if (isset($board) && is_array($board) && !empty($board['bo_subject'])) {
            $redue_title = trim(strip_tags($board['bo_subject'])) . ' | ' . $redue_brand;
        } elseif (isset($g5['title'])) {
            $redue_title = trim(strip_tags($g5['title']));
        } else {
            $redue_title = $redue_brand . ' — ' . $redue_bo;
        }
        $redue_desc = $redue_title . ' 게시판 목록입니다. 최신 글을 확인해보세요.';
        $redue_keywords = $redue_brand . ', ' . $redue_bo . ', 게시판';
    } else {
        // 일반/서브페이지
        if (isset($g5['title']) && $g5['title'] !== '') {
            $redue_title = trim(strip_tags($g5['title']));
        }
        $redue_basename = basename(parse_url($redue_path, PHP_URL_PATH));
        if ($redue_title === '' && $redue_basename && $redue_basename !== 'index.php' && $redue_basename !== '') {
            $redue_title = preg_replace('/\\.(php|html?)$/i', '', $redue_basename);
            $redue_title = str_replace(array('-', '_'), ' ', $redue_title);
            $redue_title = $redue_brand . ' — ' . $redue_title;
        }
        if ($redue_title === '') $redue_title = '${title}' !== '' ? '${title}' : $redue_brand;
        $redue_desc = '${desc}' !== '' ? '${desc}' : ($redue_title . ' — ' . $redue_brand . ' 공식 페이지입니다. 핵심 서비스와 최신 정보를 확인하세요.');
        if (preg_match('/(about|회사|소개|clinic|hospital|hospital|의원|병원)/iu', $redue_path . $redue_title)) {
            $redue_page_type = 'AboutPage';
        }
    }

    if (strlen($redue_desc) < 80) {
        $redue_desc .= ' ' . $redue_brand . '에서 제공하는 신뢰할 수 있는 정보입니다.';
    }
    if (function_exists('mb_substr') && mb_strlen($redue_desc, 'UTF-8') > 160) {
        $redue_desc = mb_substr($redue_desc, 0, 157, 'UTF-8') . '...';
    } elseif (strlen($redue_desc) > 160) {
        $redue_desc = substr($redue_desc, 0, 157) . '...';
    }

    $redue_image = rtrim($redue_origin, '/') . '/web/upload/og_image.png';
    $redue_logo = rtrim($redue_origin, '/') . '/web/upload/logo.png';

    echo '<meta name="robots" content="index, follow" />' . "\\n";
    echo '<meta name="description" content="' . htmlspecialchars($redue_desc, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta name="keywords" content="' . htmlspecialchars($redue_keywords, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<link rel="canonical" href="' . htmlspecialchars($redue_canonical, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta property="og:type" content="' . htmlspecialchars($redue_og_type, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta property="og:title" content="' . htmlspecialchars($redue_title, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta property="og:description" content="' . htmlspecialchars($redue_desc, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta property="og:url" content="' . htmlspecialchars($redue_canonical, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta property="og:image" content="' . htmlspecialchars($redue_image, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta name="twitter:card" content="summary_large_image" />' . "\\n";
    echo '<meta name="twitter:title" content="' . htmlspecialchars($redue_title, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta name="twitter:description" content="' . htmlspecialchars($redue_desc, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";
    echo '<meta name="twitter:image" content="' . htmlspecialchars($redue_image, ENT_QUOTES, 'UTF-8') . '" />' . "\\n";

    // —— 조직 유형: 병원/클리닉 키워드면 MedicalOrganization, 로컬이면 LocalBusiness ——
    $redue_org_type = '${orgType}';
    if ($redue_org_type === '' || $redue_org_type === 'Organization') {
        if (preg_match('/(병원|의원|치과|한의원|클리닉|clinic|hospital|medical)/iu', $redue_brand . $redue_title . $redue_path)) {
            $redue_org_type = 'MedicalOrganization';
        } elseif (preg_match('/(학원|카페|식당|매장|shop|store|local)/iu', $redue_brand . $redue_title)) {
            $redue_org_type = 'LocalBusiness';
        } else {
            $redue_org_type = 'Organization';
        }
    }

    $redue_graph = array();
    $redue_graph[] = array(
        '@type' => 'WebSite',
        '@id' => rtrim($redue_origin, '/') . '/#website',
        'url' => rtrim($redue_origin, '/'),
        'name' => $redue_brand,
        'description' => $redue_desc,
        'inLanguage' => 'ko-KR',
        'publisher' => array('@id' => rtrim($redue_origin, '/') . '/#organization'),
    );
    $redue_graph[] = array(
        '@type' => $redue_org_type,
        '@id' => rtrim($redue_origin, '/') . '/#organization',
        'name' => $redue_brand,
        'url' => rtrim($redue_origin, '/'),
        'logo' => $redue_logo,
    );

    $redue_page_node = array(
        '@type' => $redue_page_type,
        '@id' => $redue_canonical . '#webpage',
        'url' => $redue_canonical,
        'name' => $redue_title,
        'description' => $redue_desc,
        'isPartOf' => array('@id' => rtrim($redue_origin, '/') . '/#website'),
        'about' => array('@id' => rtrim($redue_origin, '/') . '/#organization'),
        'inLanguage' => 'ko-KR',
    );
    if ($redue_page_type === 'Article' || $redue_page_type === 'BlogPosting') {
        $redue_page_node['headline'] = $redue_title;
        $redue_page_node['mainEntityOfPage'] = $redue_canonical;
        if (!empty($view['wr_datetime'])) $redue_page_node['datePublished'] = $view['wr_datetime'];
        if (!empty($view['wr_last'])) $redue_page_node['dateModified'] = $view['wr_last'];
        if (!empty($view['wr_name'])) $redue_page_node['author'] = array('@type' => 'Person', 'name' => $view['wr_name']);
    }
    if ($redue_page_type === 'Product' && isset($it) && is_array($it)) {
        if (!empty($it['it_price'])) {
            $redue_page_node['offers'] = array(
                '@type' => 'Offer',
                'priceCurrency' => 'KRW',
                'price' => $it['it_price'],
                'availability' => 'https://schema.org/InStock',
                'url' => $redue_canonical,
            );
        }
    }
    $redue_graph[] = $redue_page_node;

    // BreadcrumbList
    $redue_crumbs = array(
        array('@type' => 'ListItem', 'position' => 1, 'name' => '홈', 'item' => rtrim($redue_origin, '/')),
    );
    $pos = 2;
    if ($redue_bo !== '') {
        $redue_crumbs[] = array(
            '@type' => 'ListItem',
            'position' => $pos++,
            'name' => $redue_bo,
            'item' => rtrim($redue_origin, '/') . '/bbs/board.php?bo_table=' . rawurlencode($redue_bo),
        );
    }
    if ($redue_wr !== '' || $redue_it !== '') {
        $redue_crumbs[] = array(
            '@type' => 'ListItem',
            'position' => $pos++,
            'name' => $redue_title,
            'item' => $redue_canonical,
        );
    } elseif ($redue_path !== '/' && $redue_path !== '/index.php') {
        $redue_crumbs[] = array(
            '@type' => 'ListItem',
            'position' => $pos++,
            'name' => $redue_title,
            'item' => $redue_canonical,
        );
    }
    $redue_graph[] = array(
        '@type' => 'BreadcrumbList',
        '@id' => $redue_canonical . '#breadcrumb',
        'itemListElement' => $redue_crumbs,
    );

    // 게시판 목록 ItemList
    if ($redue_page_type === 'CollectionPage' && isset($list) && is_array($list) && count($list) > 0) {
        $redue_items = array();
        $n = 1;
        foreach ($list as $row) {
            if (!is_array($row) || empty($row['wr_subject'])) continue;
            $itemUrl = !empty($row['href']) ? $row['href'] : ($redue_canonical . '&wr_id=' . (isset($row['wr_id']) ? $row['wr_id'] : ''));
            $redue_items[] = array(
                '@type' => 'ListItem',
                'position' => $n++,
                'url' => $itemUrl,
                'name' => trim(strip_tags($row['wr_subject'])),
            );
            if ($n > 20) break;
        }
        if (count($redue_items) > 0) {
            $redue_graph[] = array(
                '@type' => 'ItemList',
                '@id' => $redue_canonical . '#itemlist',
                'itemListElement' => $redue_items,
            );
        }
    }

    $redue_schema = array('@context' => 'https://schema.org', '@graph' => $redue_graph);
    echo '<script type="application/ld+json" id="redue-schema-jsonld">'
        . json_encode($redue_schema, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
        . '</script>' . "\\n";
}
?>`;
}

/**
 * WordPress — functions.php 에 wp_head 훅으로 포스트/페이지/카테고리 동적 연동
 */
function buildUniversalWordPressMasterBlock(data = {}) {
  const title = escapeForPhp(data.title || '');
  const desc = escapeForPhp(data.description || '');

  return `<?php
/**
 * REDUE SEO/GEO/Schema — WordPress Master (wp_head)
 * functions.php 에 1회 추가 → 전체 포스트/페이지/카테고리 커버
 */
if (!function_exists('redue_seo_master_head')) {
    function redue_seo_master_head() {
        if (is_admin()) return;
        $origin = home_url();
        $brand = get_bloginfo('name');
        $canonical = is_singular() ? get_permalink() : (is_home() || is_front_page() ? home_url('/') : get_pagenum_link());
        $title = wp_get_document_title();
        $description = get_bloginfo('description');
        $og_type = 'website';
        $page_type = 'WebPage';
        $image = '';

        if (is_singular()) {
            $post = get_post();
            if ($post) {
                $title = get_the_title($post);
                $raw = has_excerpt($post) ? get_the_excerpt($post) : wp_strip_all_tags($post->post_content);
                $description = mb_substr(trim(preg_replace('/\\s+/', ' ', $raw)), 0, 157);
                if (is_single()) { $page_type = 'Article'; $og_type = 'article'; }
                elseif (is_page()) { $page_type = 'WebPage'; }
                if (has_post_thumbnail($post)) $image = get_the_post_thumbnail_url($post, 'full');
            }
        } elseif (is_category() || is_tag() || is_tax()) {
            $page_type = 'CollectionPage';
            $term = get_queried_object();
            if ($term && !empty($term->name)) {
                $title = $term->name . ' | ' . $brand;
                $description = !empty($term->description) ? wp_strip_all_tags($term->description) : ($title . ' 아카이브');
            }
        }

        if ($description === '') $description = '${desc}' !== '' ? '${desc}' : ($brand . ' 공식 사이트');
        if ($title === '') $title = '${title}' !== '' ? '${title}' : $brand;
        if ($image === '') $image = $origin . '/og-image.png';

        echo '<meta name="robots" content="index, follow" />' . "\\n";
        echo '<meta name="description" content="' . esc_attr($description) . '" />' . "\\n";
        echo '<link rel="canonical" href="' . esc_url($canonical) . '" />' . "\\n";
        echo '<meta property="og:type" content="' . esc_attr($og_type) . '" />' . "\\n";
        echo '<meta property="og:title" content="' . esc_attr($title) . '" />' . "\\n";
        echo '<meta property="og:description" content="' . esc_attr($description) . '" />' . "\\n";
        echo '<meta property="og:url" content="' . esc_url($canonical) . '" />' . "\\n";
        echo '<meta property="og:image" content="' . esc_url($image) . '" />' . "\\n";
        echo '<meta name="twitter:card" content="summary_large_image" />' . "\\n";

        $org_type = 'Organization';
        if (preg_match('/(병원|의원|클리닉|clinic|hospital)/u', $brand . $title)) $org_type = 'MedicalOrganization';
        elseif (preg_match('/(카페|식당|매장|학원)/u', $brand . $title)) $org_type = 'LocalBusiness';

        $graph = array(
            array('@type' => 'WebSite', '@id' => $origin . '/#website', 'url' => $origin, 'name' => $brand, 'description' => $description, 'inLanguage' => 'ko-KR'),
            array('@type' => $org_type, '@id' => $origin . '/#organization', 'name' => $brand, 'url' => $origin),
            array('@type' => $page_type, '@id' => $canonical . '#webpage', 'url' => $canonical, 'name' => $title, 'description' => $description, 'isPartOf' => array('@id' => $origin . '/#website')),
            array('@type' => 'BreadcrumbList', '@id' => $canonical . '#breadcrumb', 'itemListElement' => array(
                array('@type' => 'ListItem', 'position' => 1, 'name' => '홈', 'item' => $origin),
                array('@type' => 'ListItem', 'position' => 2, 'name' => $title, 'item' => $canonical),
            )),
        );
        if (is_single()) {
            $graph[2]['@type'] = 'BlogPosting';
            $graph[2]['headline'] = $title;
            $graph[2]['datePublished'] = get_the_date('c');
            $graph[2]['dateModified'] = get_the_modified_date('c');
            $graph[2]['author'] = array('@type' => 'Person', 'name' => get_the_author());
        }
        echo '<script type="application/ld+json" id="redue-schema-jsonld">' . wp_json_encode(array('@context' => 'https://schema.org', '@graph' => $graph), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . '</script>' . "\\n";
    }
    add_action('wp_head', 'redue_seo_master_head', 1);
}
`;
}

/**
 * Cafe24 Smart Design — layout/basic/header.html 또는 layout.html
 */
function buildUniversalCafe24MasterBlock(data = {}) {
  const title = escapeHtmlAttr(data.title || '');
  const desc = escapeHtmlAttr(data.description || '');
  const brand = escapeHtmlAttr(data.siteName || '');

  return `<!-- REDUE SEO/GEO/Schema Universal Master — Cafe24 Smart Design -->
<meta name="robots" content="index, follow" />
<meta name="description" content="{if $page_description}{$page_description|escape}{elseif $product.name}{$product.name|escape} - {$shop_name|escape}{else}${desc}{/if}" />
<meta name="keywords" content="{if $page_keywords}{$page_keywords|escape}{else}{$shop_name|escape}{/if}" />
<link rel="canonical" href="{if $Shop.getDomain}https://{$Shop.getDomain}{$Shop.getRequestUri}{elseif $canonical}{$canonical}{/if}" />
<meta property="og:type" content="{if $product.name}product{else}website{/if}" />
<meta property="og:title" content="{if $page_title}{$page_title|escape}{elseif $product.name}{$product.name|escape}{else}${title}{/if}" />
<meta property="og:description" content="{if $page_description}{$page_description|escape}{elseif $product.name}{$product.name|escape}{else}${desc}{/if}" />
<meta property="og:url" content="{if $Shop.getDomain}https://{$Shop.getDomain}{$Shop.getRequestUri}{/if}" />
<meta property="og:image" content="{if $product.image}{$product.image}{elseif $og_image}{$og_image}{/if}" />
<meta name="twitter:card" content="summary_large_image" />
<script type="application/ld+json" id="redue-schema-jsonld">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "name": "{if $shop_name}{$shop_name|escape}{else}${brand}{/if}",
      "url": "{if $Shop.getDomain}https://{$Shop.getDomain}{/if}",
      "inLanguage": "ko-KR"
    },
    {
      "@type": "Organization",
      "name": "{if $shop_name}{$shop_name|escape}{else}${brand}{/if}",
      "url": "{if $Shop.getDomain}https://{$Shop.getDomain}{/if}"
    },
    {
      "@type": "{if $product.name}Product{elseif $board_no}CollectionPage{else}WebPage{/if}",
      "name": "{if $page_title}{$page_title|escape}{elseif $product.name}{$product.name|escape}{else}${title}{/if}",
      "description": "{if $page_description}{$page_description|escape}{else}${desc}{/if}",
      "url": "{if $Shop.getDomain}https://{$Shop.getDomain}{$Shop.getRequestUri}{/if}"
    },
    {
      "@type": "BreadcrumbList",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "홈", "item": "{if $Shop.getDomain}https://{$Shop.getDomain}/{/if}" },
        { "@type": "ListItem", "position": 2, "name": "{if $page_title}{$page_title|escape}{elseif $product.name}{$product.name|escape}{else}Page{/if}" }
      ]
    }
  ]
}
</script>
<!-- /REDUE Cafe24 Master -->`;
}

/**
 * Next.js App Router — app/layout.tsx Metadata + JSON-LD Script
 */
function buildUniversalNextMasterBlock(data = {}) {
  const title = escapeForJs(data.title || 'Site');
  const desc = escapeForJs(data.description || '');
  const url = escapeForJs(data.targetUrl || '');

  return `/* REDUE SEO/GEO/Schema Universal Master — Next.js App Router */
import type { Metadata } from 'next';
import Script from 'next/script';

export const metadata: Metadata = {
  title: {
    default: '${title}',
    template: '%s | ${title}',
  },
  description: '${desc}',
  robots: { index: true, follow: true },
  alternates: { canonical: '${url}' },
  openGraph: {
    type: 'website',
    title: '${title}',
    description: '${desc}',
    url: '${url}',
    siteName: '${title}',
  },
  twitter: {
    card: 'summary_large_image',
    title: '${title}',
    description: '${desc}',
  },
};

const redueJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': '${url}/#website',
      url: '${url}',
      name: '${title}',
      description: '${desc}',
      inLanguage: 'ko-KR',
    },
    {
      '@type': 'Organization',
      '@id': '${url}/#organization',
      name: '${title}',
      url: '${url}',
    },
    {
      '@type': 'WebPage',
      '@id': '${url}/#webpage',
      url: '${url}',
      name: '${title}',
      description: '${desc}',
      isPartOf: { '@id': '${url}/#website' },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '홈', item: '${url}' },
      ],
    },
  ],
};

/** layout.tsx 본문에 <RedueJsonLd /> 를 포함하세요 — 하위 페이지 metadata generateMetadata 로 덮어쓰기 가능 */
export function RedueJsonLd() {
  return (
    <Script
      id="redue-schema-jsonld"
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(redueJsonLd) }}
    />
  );
}
`;
}

/**
 * 일반 HTML — index.html / header 정적 폴백 (+ 클라이언트 동적 canonical)
 */
function buildUniversalHtmlMasterBlock(data = {}) {
  const title = escapeHtmlAttr(data.title || '');
  const desc = escapeHtmlAttr(data.description || '');
  const url = escapeHtmlAttr(data.targetUrl || '');
  const brand = escapeHtmlAttr(data.siteName || title);

  return `<!-- REDUE SEO/GEO/Schema Universal Master — HTML -->
<meta name="robots" content="index, follow" />
<meta name="description" content="${desc}" />
<link rel="canonical" href="${url}" id="redue-canonical" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${title}" />
<meta property="og:description" content="${desc}" />
<meta property="og:url" content="${url}" />
<meta name="twitter:card" content="summary_large_image" />
<script type="application/ld+json" id="redue-schema-jsonld">
{"@context":"https://schema.org","@graph":[
{"@type":"WebSite","name":"${brand}","url":"${url}","description":"${desc}","inLanguage":"ko-KR"},
{"@type":"Organization","name":"${brand}","url":"${url}"},
{"@type":"WebPage","name":"${title}","url":"${url}","description":"${desc}"},
{"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"홈","item":"${url}"}]}
]}
</script>
<script id="redue-dynamic-canonical">
(function(){try{var c=document.getElementById('redue-canonical');if(c)c.href=location.origin+location.pathname;}catch(e){}})();
</script>
<!-- /REDUE HTML Master -->`;
}

/**
 * CMS 키에 맞는 마스터 블록 반환
 */
function buildMasterInjectionBlock(cmsKeyOrType, data = {}) {
  const key = String(cmsKeyOrType || '')
    .toLowerCase()
    .replace(/\s+/g, '');

  if (key.includes('wordpress') || key === 'wp') {
    return { dialect: 'wordpress', code: buildUniversalWordPressMasterBlock(data), targetHint: 'functions.php' };
  }
  if (key.includes('cafe24')) {
    return { dialect: 'smarty', code: buildUniversalCafe24MasterBlock(data), targetHint: 'layout/basic/header.html' };
  }
  if (key.includes('next')) {
    return { dialect: 'nextjs', code: buildUniversalNextMasterBlock(data), targetHint: 'app/layout.tsx' };
  }
  if (key === 'html') {
    return { dialect: 'html', code: buildUniversalHtmlMasterBlock(data), targetHint: 'index.html' };
  }
  // gnuboard / php / default
  return {
    dialect: 'php',
    code: buildUniversalPhpMasterBlock(data),
    targetHint: key.includes('gnuboard') ? 'head.sub.php' : 'header.php',
  };
}

module.exports = {
  buildUniversalPhpMasterBlock,
  buildUniversalWordPressMasterBlock,
  buildUniversalCafe24MasterBlock,
  buildUniversalNextMasterBlock,
  buildUniversalHtmlMasterBlock,
  buildMasterInjectionBlock,
};
