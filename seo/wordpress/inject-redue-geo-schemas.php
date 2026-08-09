<?php
/**
 * REDUE GEO/SEO — WordPress 페이지별 JSON-LD 스키마 자동 주입 엔진
 *
 * 적용 방법 (택 1):
 *  1) 테마 functions.php 맨 아래에 require_once 로 포함
 *     require_once get_stylesheet_directory() . '/inject-redue-geo-schemas.php';
 *  2) Code Snippets 플러그인 등으로 본 파일 내용 전체를 붙여넣기
 *  3) 자식 테마 functions.php 에 그대로 복사
 *
 * @package REDUE_SEO_Inspector
 */

if (!defined('ABSPATH')) {
    exit;
}

/**
 * ── 사이트별 커스텀 설정 (필요 시 수정) ──────────────────────────────
 * LocalBusiness / Service / FAQ 등 정적 메타는 여기 또는
 * 테마 커스터마이저 / ACF 옵션에서 오버라이드하세요.
 */
if (!function_exists('redue_geo_schema_config')) {
    function redue_geo_schema_config()
    {
        $defaults = array(
            'telephone'   => '+82-2-0000-0000',
            'email'       => 'contact@example.com',
            'street'      => '테헤란로 123',
            'locality'    => '강남구',
            'region'      => '서울특별시',
            'postal'     => '06234',
            'country'     => 'KR',
            'latitude'    => 37.5012,
            'longitude'   => 127.0396,
            'price_range' => '$$',
            'same_as'     => array(
                // 'https://www.instagram.com/yourbrand',
                // 'https://blog.naver.com/yourbrand',
            ),
            'opening_hours' => array(
                array(
                    'days'  => array('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'),
                    'opens' => '09:00',
                    'closes'=> '18:00',
                ),
                array(
                    'days'  => array('Saturday'),
                    'opens' => '10:00',
                    'closes'=> '14:00',
                ),
            ),
            // 서비스/OfferCatalog 항목 (slug·제목 기준으로 동적 보강 가능)
            'services' => array(
                array(
                    'name'        => 'SEO 컨설팅',
                    'description' => '검색엔진 최적화 및 기술 SEO 진단·개선',
                    'url'         => '',
                ),
                array(
                    'name'        => 'GEO 최적화',
                    'description' => '생성형 AI 인용·지역 검색 최적화',
                    'url'         => '',
                ),
                array(
                    'name'        => '스키마 마크업',
                    'description' => 'Schema.org JSON-LD 구조화 데이터 설계·주입',
                    'url'         => '',
                ),
            ),
            // FAQ 기본 항목 (페이지 본문에서 Q&A 파싱 실패 시 폴백)
            'faqs' => array(
                array(
                    'question' => '서비스 상담은 어떻게 신청하나요?',
                    'answer'   => '문의 페이지 또는 전화로 상담을 신청하실 수 있습니다.',
                ),
                array(
                    'question' => '오프라인 매장 방문이 가능한가요?',
                    'answer'   => '네, 오시는길 페이지의 주소와 영업시간을 확인해 주세요.',
                ),
            ),
            // Conditional Tags 매칭용 페이지 슬러그 (복수 허용)
            'slugs' => array(
                'about'     => array('about', 'about-us', 'company', 'brand', '소개', '회사소개'),
                'service'   => array('service', 'services', 'product', 'products', '서비스'),
                'portfolio' => array('portfolio', 'works', 'projects', '포트폴리오'),
                'faq'       => array('faq', 'faqs', '자주묻는질문', '질의응답'),
                'contact'   => array('contact', 'inquiry', '문의', '문의하기'),
                'location'  => array('location', 'store', 'offline', 'visit', '오시는길', '매장', '오프라인'),
            ),
            // 커스텀 포스트 타입을 서비스 페이지로 취급
            'service_post_types' => array('service', 'services', 'product'),
        );

        /**
         * 필터로 오버라이드 예:
         * add_filter('redue_geo_schema_config', function ($cfg) { $cfg['telephone'] = '+82-10-...'; return $cfg; });
         */
        return apply_filters('redue_geo_schema_config', $defaults);
    }
}

/**
 * 현재 페이지가 주어진 슬러그 목록(또는 ID)과 매칭되는지 확인
 */
if (!function_exists('redue_is_page_slug')) {
    function redue_is_page_slug($slugs)
    {
        if (!is_page()) {
            return false;
        }
        $slugs = (array) $slugs;
        foreach ($slugs as $slug) {
            if (is_page($slug)) {
                return true;
            }
        }
        // 경로/제목 보조 매칭 (다국어·커스텀 permalink)
        $obj = get_queried_object();
        if ($obj && !empty($obj->post_name) && in_array($obj->post_name, $slugs, true)) {
            return true;
        }
        return false;
    }
}

/**
 * 페이지 컨텍스트 메타 (제목·URL·이미지·설명) 동적 바인딩
 */
if (!function_exists('redue_geo_page_context')) {
    function redue_geo_page_context()
    {
        $origin  = untrailingslashit(home_url());
        $brand   = get_bloginfo('name');
        $desc    = get_bloginfo('description');
        $url     = $origin . '/';
        $title   = $brand;
        $image   = '';
        $in_lang = 'ko-KR';

        if (is_singular()) {
            $post = get_queried_object();
            if ($post instanceof WP_Post) {
                $title = get_the_title($post);
                $url   = get_permalink($post);
                if (has_post_thumbnail($post)) {
                    $image = get_the_post_thumbnail_url($post, 'full');
                }
                if (has_excerpt($post)) {
                    $desc = wp_strip_all_tags(get_the_excerpt($post));
                } else {
                    $raw  = wp_strip_all_tags($post->post_content);
                    $desc = mb_substr(trim(preg_replace('/\s+/u', ' ', $raw)), 0, 160);
                }
            }
        } elseif (is_front_page() || is_home()) {
            $url   = trailingslashit($origin);
            $title = $brand;
        } elseif (is_category() || is_tag() || is_tax()) {
            $term = get_queried_object();
            if ($term && !is_wp_error($term)) {
                $title = $term->name;
                $url   = get_term_link($term);
                if (!is_wp_error($url) && !empty($term->description)) {
                    $desc = wp_strip_all_tags($term->description);
                }
            }
        }

        if ($desc === '') {
            $desc = $brand . ' 공식 사이트';
        }
        if ($image === '') {
            $custom = get_site_icon_url(512);
            $image  = $custom ? $custom : ($origin . '/og-image.png');
        }

        return array(
            'origin'      => $origin,
            'brand'       => $brand,
            'title'       => $title,
            'description' => $desc,
            'url'         => $url,
            'image'       => $image,
            'inLanguage'  => $in_lang,
            'website_id'  => $origin . '/#website',
            'org_id'      => $origin . '/#organization',
            'page_id'     => untrailingslashit($url) . '#webpage',
            'crumb_id'    => untrailingslashit($url) . '#breadcrumb',
        );
    }
}

/**
 * Organization 스키마 노드
 */
if (!function_exists('redue_schema_organization')) {
    function redue_schema_organization($ctx, $cfg)
    {
        $node = array(
            '@type' => 'Organization',
            '@id'   => $ctx['org_id'],
            'name'  => $ctx['brand'],
            'url'   => $ctx['origin'] . '/',
            'logo'  => array(
                '@type' => 'ImageObject',
                'url'   => $ctx['image'],
            ),
            'image'     => $ctx['image'],
            'telephone' => $cfg['telephone'],
            'email'     => $cfg['email'],
            'address'   => array(
                '@type'           => 'PostalAddress',
                'streetAddress'   => $cfg['street'],
                'addressLocality' => $cfg['locality'],
                'addressRegion'   => $cfg['region'],
                'postalCode'    => $cfg['postal'],
                'addressCountry'  => $cfg['country'],
            ),
        );
        if (!empty($cfg['same_as']) && is_array($cfg['same_as'])) {
            $node['sameAs'] = array_values(array_filter($cfg['same_as']));
        }
        return $node;
    }
}

/**
 * WebSite 스키마 노드
 */
if (!function_exists('redue_schema_website')) {
    function redue_schema_website($ctx)
    {
        return array(
            '@type'       => 'WebSite',
            '@id'         => $ctx['website_id'],
            'url'         => $ctx['origin'] . '/',
            'name'        => $ctx['brand'],
            'description' => $ctx['description'],
            'inLanguage'  => $ctx['inLanguage'],
            'publisher'   => array('@id' => $ctx['org_id']),
            'potentialAction' => array(
                '@type'       => 'SearchAction',
                'target'      => array(
                    '@type'       => 'EntryPoint',
                    'urlTemplate' => $ctx['origin'] . '/?s={search_term_string}',
                ),
                'query-input' => 'required name=search_term_string',
            ),
        );
    }
}

/**
 * BreadcrumbList 스키마 노드
 */
if (!function_exists('redue_schema_breadcrumb')) {
    function redue_schema_breadcrumb($ctx, $include_current = true)
    {
        $items = array(
            array(
                '@type'    => 'ListItem',
                'position' => 1,
                'name'     => '홈',
                'item'     => $ctx['origin'] . '/',
            ),
        );
        if ($include_current && !(is_front_page() || is_home())) {
            $items[] = array(
                '@type'    => 'ListItem',
                'position' => 2,
                'name'     => $ctx['title'],
                'item'     => $ctx['url'],
            );
        }
        return array(
            '@type'           => 'BreadcrumbList',
            '@id'             => $ctx['crumb_id'],
            'itemListElement' => $items,
        );
    }
}

/**
 * Service + OfferCatalog 노드 묶음
 */
if (!function_exists('redue_schema_service_catalog')) {
    function redue_schema_service_catalog($ctx, $cfg)
    {
        $offers = array();
        $i = 1;
        foreach ((array) $cfg['services'] as $svc) {
            $svc_url = !empty($svc['url']) ? $svc['url'] : $ctx['url'];
            $offers[] = array(
                '@type'       => 'Offer',
                'position'    => $i++,
                'itemOffered' => array(
                    '@type'       => 'Service',
                    'name'        => $svc['name'],
                    'description' => isset($svc['description']) ? $svc['description'] : '',
                    'url'         => $svc_url,
                    'provider'    => array('@id' => $ctx['org_id']),
                ),
            );
        }

        $service = array(
            '@type'       => 'Service',
            '@id'         => untrailingslashit($ctx['url']) . '#service',
            'name'        => $ctx['title'],
            'description' => $ctx['description'],
            'url'         => $ctx['url'],
            'image'       => $ctx['image'],
            'provider'    => array('@id' => $ctx['org_id']),
            'isPartOf'    => array('@id' => $ctx['website_id']),
            'about'       => array('@id' => $ctx['org_id']),
        );

        $catalog = array(
            '@type'           => 'OfferCatalog',
            '@id'             => untrailingslashit($ctx['url']) . '#offercatalog',
            'name'            => $ctx['brand'] . ' 서비스 목록',
            'description'     => $ctx['description'],
            'url'             => $ctx['url'],
            'itemListElement' => $offers,
            'isPartOf'        => array('@id' => $ctx['website_id']),
            'about'           => array('@id' => $ctx['org_id']),
        );

        return array($service, $catalog);
    }
}

/**
 * AboutPage 스키마
 */
if (!function_exists('redue_schema_about_page')) {
    function redue_schema_about_page($ctx)
    {
        return array(
            '@type'       => 'AboutPage',
            '@id'         => $ctx['page_id'],
            'url'         => $ctx['url'],
            'name'        => $ctx['title'],
            'description' => $ctx['description'],
            'image'       => $ctx['image'],
            'inLanguage'  => $ctx['inLanguage'],
            'isPartOf'    => array('@id' => $ctx['website_id']),
            'about'       => array('@id' => $ctx['org_id']),
            'mainEntity'  => array('@id' => $ctx['org_id']),
        );
    }
}

/**
 * CollectionPage (포트폴리오)
 */
if (!function_exists('redue_schema_portfolio_page')) {
    function redue_schema_portfolio_page($ctx)
    {
        return array(
            '@type'       => 'CollectionPage',
            '@id'         => $ctx['page_id'],
            'url'         => $ctx['url'],
            'name'        => $ctx['title'],
            'description' => $ctx['description'],
            'image'       => $ctx['image'],
            'inLanguage'  => $ctx['inLanguage'],
            'isPartOf'    => array('@id' => $ctx['website_id']),
            'about'       => array('@id' => $ctx['org_id']),
        );
    }
}

/**
 * FAQPage — 설정값 + 본문에서 Q&A 추출
 */
if (!function_exists('redue_extract_faq_from_content')) {
    function redue_extract_faq_from_content($content)
    {
        $faqs = array();
        // <h2/h3>질문</h2/h3> + 다음 단락 답변
        if (preg_match_all(
            '/<h[23][^>]*>(.*?)<\/h[23]>\s*(?:<p[^>]*>)(.*?)(?:<\/p>)/isu',
            $content,
            $m,
            PREG_SET_ORDER
        )) {
            foreach ($m as $row) {
                $q = trim(wp_strip_all_tags($row[1]));
                $a = trim(wp_strip_all_tags($row[2]));
                if ($q !== '' && $a !== '') {
                    $faqs[] = array('question' => $q, 'answer' => $a);
                }
            }
        }
        // details/summary 패턴
        if (empty($faqs) && preg_match_all(
            '/<summary[^>]*>(.*?)<\/summary>\s*(?:<p[^>]*>)?(.*?)(?:<\/p>)?(?=<\/details>)/isu',
            $content,
            $m2,
            PREG_SET_ORDER
        )) {
            foreach ($m2 as $row) {
                $q = trim(wp_strip_all_tags($row[1]));
                $a = trim(wp_strip_all_tags($row[2]));
                if ($q !== '' && $a !== '') {
                    $faqs[] = array('question' => $q, 'answer' => $a);
                }
            }
        }
        return $faqs;
    }
}

if (!function_exists('redue_schema_faq_page')) {
    function redue_schema_faq_page($ctx, $cfg)
    {
        $faqs = array();
        if (is_singular()) {
            $post = get_queried_object();
            if ($post instanceof WP_Post) {
                $faqs = redue_extract_faq_from_content($post->post_content);
            }
        }
        if (empty($faqs)) {
            $faqs = (array) $cfg['faqs'];
        }

        $entities = array();
        foreach ($faqs as $faq) {
            if (empty($faq['question']) || empty($faq['answer'])) {
                continue;
            }
            $entities[] = array(
                '@type'          => 'Question',
                'name'           => $faq['question'],
                'acceptedAnswer' => array(
                    '@type' => 'Answer',
                    'text'  => $faq['answer'],
                ),
            );
        }

        return array(
            '@type'       => 'FAQPage',
            '@id'         => $ctx['page_id'],
            'url'         => $ctx['url'],
            'name'        => $ctx['title'],
            'description' => $ctx['description'],
            'image'       => $ctx['image'],
            'inLanguage'  => $ctx['inLanguage'],
            'isPartOf'    => array('@id' => $ctx['website_id']),
            'about'       => array('@id' => $ctx['org_id']),
            'mainEntity'  => $entities,
        );
    }
}

/**
 * LocalBusiness (오시는길 / 문의 / 오프라인 매장)
 */
if (!function_exists('redue_schema_local_business')) {
    function redue_schema_local_business($ctx, $cfg)
    {
        $hours = array();
        foreach ((array) $cfg['opening_hours'] as $slot) {
            $hours[] = array(
                '@type'     => 'OpeningHoursSpecification',
                'dayOfWeek' => $slot['days'],
                'opens'     => $slot['opens'],
                'closes'    => $slot['closes'],
            );
        }

        return array(
            '@type'     => 'LocalBusiness',
            '@id'       => $ctx['origin'] . '/#localbusiness',
            'name'      => $ctx['brand'],
            'url'       => $ctx['url'],
            'image'     => $ctx['image'],
            'telephone' => $cfg['telephone'],
            'email'     => $cfg['email'],
            'priceRange'=> $cfg['price_range'],
            'address'   => array(
                '@type'           => 'PostalAddress',
                'streetAddress'   => $cfg['street'],
                'addressLocality' => $cfg['locality'],
                'addressRegion'   => $cfg['region'],
                'postalCode'    => $cfg['postal'],
                'addressCountry'  => $cfg['country'],
            ),
            'geo' => array(
                '@type'     => 'GeoCoordinates',
                'latitude'  => (float) $cfg['latitude'],
                'longitude' => (float) $cfg['longitude'],
            ),
            'openingHoursSpecification' => $hours,
            'isPartOf' => array('@id' => $ctx['website_id']),
            'parentOrganization' => array('@id' => $ctx['org_id']),
        );
    }
}

/**
 * ContactPage 래퍼 (문의 페이지)
 */
if (!function_exists('redue_schema_contact_page')) {
    function redue_schema_contact_page($ctx)
    {
        return array(
            '@type'       => 'ContactPage',
            '@id'         => $ctx['page_id'],
            'url'         => $ctx['url'],
            'name'        => $ctx['title'],
            'description' => $ctx['description'],
            'image'       => $ctx['image'],
            'inLanguage'  => $ctx['inLanguage'],
            'isPartOf'    => array('@id' => $ctx['website_id']),
            'about'       => array('@id' => $ctx['org_id']),
            'mainEntity'  => array('@id' => $ctx['origin'] . '/#localbusiness'),
        );
    }
}

/**
 * 페이지 유형 판별
 *
 * @return string home|about|service|portfolio|faq|contact|location|default
 */
if (!function_exists('redue_detect_page_kind')) {
    function redue_detect_page_kind($cfg)
    {
        if (is_front_page() || is_home()) {
            return 'home';
        }

        $slugs = $cfg['slugs'];

        if (redue_is_page_slug($slugs['about'])) {
            return 'about';
        }
        if (redue_is_page_slug($slugs['faq'])) {
            return 'faq';
        }
        if (redue_is_page_slug($slugs['contact'])) {
            return 'contact';
        }
        if (redue_is_page_slug($slugs['location'])) {
            return 'location';
        }
        if (redue_is_page_slug($slugs['portfolio'])) {
            return 'portfolio';
        }
        if (redue_is_page_slug($slugs['service'])) {
            return 'service';
        }

        // 커스텀 포스트 타입 (서비스/상품)
        if (is_singular($cfg['service_post_types']) || is_post_type_archive($cfg['service_post_types'])) {
            return 'service';
        }

        return 'default';
    }
}

/**
 * 종류별 @graph 조립
 */
if (!function_exists('redue_build_schema_graph')) {
    function redue_build_schema_graph($kind, $ctx, $cfg)
    {
        $graph = array();

        switch ($kind) {
            case 'home':
                $graph[] = redue_schema_website($ctx);
                $graph[] = redue_schema_organization($ctx, $cfg);
                $graph[] = redue_schema_breadcrumb($ctx, false);
                break;

            case 'about':
                $graph[] = redue_schema_website($ctx);
                $graph[] = redue_schema_organization($ctx, $cfg);
                $graph[] = redue_schema_about_page($ctx);
                list($service) = redue_schema_service_catalog($ctx, $cfg);
                $graph[] = $service;
                $graph[] = redue_schema_breadcrumb($ctx);
                break;

            case 'service':
                $graph[] = redue_schema_website($ctx);
                $graph[] = redue_schema_organization($ctx, $cfg);
                $parts = redue_schema_service_catalog($ctx, $cfg);
                $graph[] = $parts[0];
                $graph[] = $parts[1];
                $graph[] = redue_schema_breadcrumb($ctx);
                break;

            case 'portfolio':
                $graph[] = redue_schema_website($ctx);
                $graph[] = redue_schema_organization($ctx, $cfg);
                $graph[] = redue_schema_portfolio_page($ctx);
                $graph[] = redue_schema_breadcrumb($ctx);
                break;

            case 'faq':
                $graph[] = redue_schema_website($ctx);
                $graph[] = redue_schema_organization($ctx, $cfg);
                $graph[] = redue_schema_faq_page($ctx, $cfg);
                $graph[] = redue_schema_breadcrumb($ctx);
                break;

            case 'contact':
            case 'location':
                $graph[] = redue_schema_website($ctx);
                $graph[] = redue_schema_organization($ctx, $cfg);
                $graph[] = redue_schema_local_business($ctx, $cfg);
                if ($kind === 'contact') {
                    $graph[] = redue_schema_contact_page($ctx);
                } else {
                    $graph[] = array(
                        '@type'       => 'WebPage',
                        '@id'         => $ctx['page_id'],
                        'url'         => $ctx['url'],
                        'name'        => $ctx['title'],
                        'description' => $ctx['description'],
                        'image'       => $ctx['image'],
                        'isPartOf'    => array('@id' => $ctx['website_id']),
                        'about'       => array('@id' => $ctx['origin'] . '/#localbusiness'),
                        'mainEntity'  => array('@id' => $ctx['origin'] . '/#localbusiness'),
                    );
                }
                $graph[] = redue_schema_breadcrumb($ctx);
                break;

            default:
                // 일반 페이지/포스트 — 최소 WebPage + 조직 + 브레드크럼
                $graph[] = redue_schema_website($ctx);
                $graph[] = redue_schema_organization($ctx, $cfg);
                $page_type = is_single() ? 'BlogPosting' : 'WebPage';
                $page = array(
                    '@type'       => $page_type,
                    '@id'         => $ctx['page_id'],
                    'url'         => $ctx['url'],
                    'name'        => $ctx['title'],
                    'description' => $ctx['description'],
                    'image'       => $ctx['image'],
                    'inLanguage'  => $ctx['inLanguage'],
                    'isPartOf'    => array('@id' => $ctx['website_id']),
                    'about'       => array('@id' => $ctx['org_id']),
                );
                if ($page_type === 'BlogPosting') {
                    $page['headline']      = $ctx['title'];
                    $page['datePublished'] = get_the_date('c');
                    $page['dateModified']  = get_the_modified_date('c');
                    $page['author']        = array(
                        '@type' => 'Person',
                        'name'  => get_the_author(),
                    );
                }
                $graph[] = $page;
                $graph[] = redue_schema_breadcrumb($ctx);
                break;
        }

        /**
         * 그래프 후처리 필터
         * add_filter('redue_geo_schema_graph', fn($graph, $kind, $ctx) => $graph, 10, 3);
         */
        return apply_filters('redue_geo_schema_graph', $graph, $kind, $ctx);
    }
}

/**
 * wp_head 최우선 JSON-LD 주입
 */
if (!function_exists('inject_redue_geo_schemas')) {
    function inject_redue_geo_schemas()
    {
        // 관리자·피드·미리보기 등에서는 실행하지 않음
        if (is_admin() || is_feed() || is_preview()) {
            return;
        }

        $cfg  = redue_geo_schema_config();
        $ctx  = redue_geo_page_context();
        $kind = redue_detect_page_kind($cfg);
        $graph = redue_build_schema_graph($kind, $ctx, $cfg);

        if (empty($graph)) {
            return;
        }

        $schema = array(
            '@context' => 'https://schema.org',
            '@graph'   => $graph,
        );

        $json = wp_json_encode(
            $schema,
            JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT
        );

        // wp_json_encode 미지원 환경 폴백
        if ($json === false || $json === null) {
            $json = json_encode(
                $schema,
                JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT
            );
        }

        if (!$json) {
            return;
        }

        echo "\n<!-- REDUE GEO/SEO JSON-LD (" . esc_html($kind) . ") -->\n";
        echo '<script type="application/ld+json" id="redue-schema-jsonld">' . "\n";
        echo $json . "\n";
        echo '</script>' . "\n";
        echo "<!-- /REDUE GEO/SEO JSON-LD -->\n";
    }
}

add_action('wp_head', 'inject_redue_geo_schemas', 1);
