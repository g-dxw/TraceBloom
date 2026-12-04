<script lang="ts">
    import { _, locale } from 'svelte-i18n';

    const site = {
        name: '最美轨迹 · TraceBloom',
        url: 'https://trace-bloom.cqaiclub.online/',
        image: 'https://trace-bloom.cqaiclub.online/share/tracebloom-v1.png',
    };
    const language = $derived($locale === 'zh' ? 'zh-CN' : 'en');
    // Escape HTML delimiters so JSON can safely live inside a script element.
    const structuredData = $derived(JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'WebSite',
                '@id': `${site.url}#website`,
                name: site.name,
                alternateName: ['最美轨迹', 'TraceBloom'],
                url: site.url,
                inLanguage: language,
            },
            {
                '@type': 'WebApplication',
                '@id': `${site.url}#application`,
                name: site.name,
                url: site.url,
                description: $_('route-frame-description'),
                image: site.image,
                inLanguage: language,
                applicationCategory: 'DesignApplication',
                operatingSystem: 'Web',
                isAccessibleForFree: true,
                offers: { '@type': 'Offer', price: '0', priceCurrency: 'CNY' },
                isPartOf: { '@id': `${site.url}#website` },
            },
        ],
    }).replace(/</g, '\\u003c'));
</script>

<svelte:head>
    <title>{$_('route-frame-page-title')}</title>
    <meta name="google-site-verification" content="NH7Hg7vhCJlWiTYMAzx2rjM8e3dG5A58RB5OiThRDAU" />
    <meta name="description" content={$_('route-frame-description')} />
    <meta name="theme-color" content="#f5f3ed" />
    <link rel="canonical" href={site.url} />
    <link rel="image_src" href={site.image} />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content={site.name} />
    <meta property="og:title" content={$_('route-frame-page-title')} />
    <meta property="og:description" content={$_('route-frame-description')} />
    <meta property="og:locale" content={language === 'zh-CN' ? 'zh_CN' : 'en_US'} />
    <meta property="og:url" content={site.url} />
    <meta property="og:image" content={site.image} />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="512" />
    <meta property="og:image:height" content="512" />
    <meta property="og:image:alt" content={$_('route-frame-site-image-alt')} />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content={$_('route-frame-page-title')} />
    <meta name="twitter:description" content={$_('route-frame-description')} />
    <meta name="twitter:image" content={site.image} />
    <meta name="twitter:image:alt" content={$_('route-frame-site-image-alt')} />
    {@html `<script type="application/ld+json">${structuredData}</script>`}
</svelte:head>
