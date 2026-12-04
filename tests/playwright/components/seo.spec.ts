import { DOMParser, type Element } from '@xmldom/xmldom';
import { readdir } from 'node:fs/promises';
import { expect, test, type APIRequestContext } from '@playwright/test';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';
const productionRoot = 'https://trace-bloom.cqaiclub.online/';

test.use({ baseURL });

function parseHead(html: string) {
    const opening = html.match(/<html\b[^>]*>/i)?.[0];
    const heads = [...html.matchAll(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi)];
    expect(opening, 'The HTTP response includes the document language').toBeTruthy();
    expect(heads, 'SEO metadata is rendered into one HTML head on the server').toHaveLength(1);
    return new DOMParser({ onError: () => { throw new Error('Invalid server-rendered head'); } })
        .parseFromString(`${opening}${heads[0][0]}</html>`, 'text/html');
}

function uniqueAttribute(elements: Element[], attribute: string, label: string) {
    expect(elements, `${label} appears exactly once`).toHaveLength(1);
    const value = elements[0].getAttribute(attribute);
    expect(value, `${label} has a value`).toBeTruthy();
    return value!;
}

function metadata(document: ReturnType<typeof parseHead>, key: string, attribute = 'name') {
    return uniqueAttribute(
        Array.from(document.getElementsByTagName('meta')).filter(element => element.getAttribute(attribute) === key),
        'content', key,
    );
}

function structuredNodes(value: unknown): Record<string, unknown>[] {
    if (Array.isArray(value)) return value.flatMap(structuredNodes);
    if (!value || typeof value !== 'object') return [];
    const node = value as Record<string, unknown>;
    return [node, ...structuredNodes(node['@graph'])];
}

function assertHomepageOutline(html: string) {
    const document = new DOMParser({ onError: () => { throw new Error('Invalid server-rendered HTML'); } })
        .parseFromString(html, 'text/html');
    const mains = Array.from(document.getElementsByTagName('main'));
    expect(mains, 'The page has one main landmark in its server-rendered HTML').toHaveLength(1);
    const headings = Array.from(document.getElementsByTagName('h1'));
    expect(headings, 'The page has one primary heading').toHaveLength(1);
    expect(headings[0].textContent?.trim()).toBeTruthy();
    expect(Array.from(mains[0].getElementsByTagName('h1'))).toHaveLength(1);

    const hasClass = (element: Element, name: string) => (element.getAttribute('class') ?? '').split(/\s+/).includes(name);
    const guides = Array.from(mains[0].getElementsByTagName('section')).filter(element => hasClass(element, 'tool-guide'));
    expect(guides, 'The tool guide is available to crawlers without JavaScript').toHaveLength(1);
    expect(guides[0].textContent?.trim().length).toBeGreaterThan(80);
    expect(Array.from(guides[0].getElementsByTagName('h2'))).toHaveLength(1);
    const sections = Array.from(mains[0].getElementsByTagName('*')).filter(element => hasClass(element, 'editor-section'));
    expect(sections.length, 'The editor exposes named sections').toBeGreaterThan(0);
    for (const section of sections) {
        const sectionHeadings = Array.from(section.getElementsByTagName('h2'));
        expect(sectionHeadings, 'Each editor section has a second-level heading').toHaveLength(1);
        expect(sectionHeadings[0].textContent?.trim()).toBeTruthy();
    }
}

function assertPageMetadata(html: string, language: 'zh' | 'en') {
    assertHomepageOutline(html);
    const document = parseHead(html);
    const root = document.documentElement;
    if (!root) throw new Error('The server-rendered document has no HTML root');
    const brand = language === 'zh' ? '最美轨迹' : 'TraceBloom';
    expect(root.getAttribute('lang')?.split('-')[0]).toBe(language);
    const titles = Array.from(document.getElementsByTagName('title'));
    expect(titles).toHaveLength(1);
    expect(titles[0].textContent).toContain(brand);
    expect(metadata(document, 'google-site-verification')).toBe('NH7Hg7vhCJlWiTYMAzx2rjM8e3dG5A58RB5OiThRDAU');
    const description = metadata(document, 'description');
    expect(description.length).toBeGreaterThan(20);
    if (language === 'zh') expect(description).toMatch(/[\u3400-\u9fff]/);
    else expect(description).toMatch(/[A-Za-z]{4}/);
    const canonical = uniqueAttribute(
        Array.from(document.getElementsByTagName('link')).filter(element => element.getAttribute('rel') === 'canonical'),
        'href', 'canonical URL',
    );
    expect(canonical).toBe(productionRoot);
    expect(metadata(document, 'og:url', 'property')).toBe(productionRoot);
    expect(metadata(document, 'og:site_name', 'property')).toContain(brand);
    expect(metadata(document, 'og:title', 'property')).toContain(brand);
    expect(metadata(document, 'twitter:title')).toContain(brand);
    expect(metadata(document, 'og:description', 'property')).toBe(description);
    expect(metadata(document, 'twitter:description')).toBe(description);
    expect(metadata(document, 'og:locale', 'property')).toMatch(new RegExp(`^${language}_`));

    const jsonScripts = Array.from(document.getElementsByTagName('script'))
        .filter(element => element.getAttribute('type') === 'application/ld+json');
    expect(jsonScripts.length, 'Search crawlers receive JSON-LD without running JavaScript').toBeGreaterThan(0);
    const nodes = jsonScripts.flatMap(script => structuredNodes(JSON.parse(script.textContent ?? '')));
    for (const expectedType of ['WebSite', 'WebApplication']) {
        const matches = nodes.filter(node => {
            const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
            return types.some(type => typeof type === 'string' && type.split(/[\/#]/).at(-1) === expectedType);
        });
        expect(matches, `JSON-LD describes one ${expectedType}`).toHaveLength(1);
        expect(matches[0].name).toEqual(expect.any(String));
        expect(matches[0].name).toContain(brand);
        expect(matches[0].url).toBe(productionRoot);
    }
    return { description };
}

async function homepage(request: APIRequestContext, headers: Record<string, string>) {
    const response = await request.get('/', { headers });
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/^text\/html\b/i);
    return response.text();
}

for (const language of ['zh', 'en'] as const) {
    test(`renders localized ${language} SEO metadata in the HTTP response and honors its language cookie`, async ({ request }) => {
        const html = await homepage(request, {
            cookie: `tracebloom_locale=${language}`,
            'accept-language': language === 'zh' ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9',
        });
        assertPageMetadata(html, language);
    });
}

test('preserves browser language preferences and defaults to English with localized descriptions', async ({ request }) => {
    const [chinese, english] = await Promise.all([
        homepage(request, { 'accept-language': 'zh-CN,zh;q=0.9' }),
        homepage(request, { 'accept-language': '' }),
    ]);
    const zh = assertPageMetadata(chinese, 'zh');
    const en = assertPageMetadata(english, 'en');
    expect(zh.description).not.toBe(en.description);
});

test('serves a public robots policy allowing the homepage and advertising the production sitemap', async ({ request }) => {
    const response = await request.get('/robots.txt');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/^text\/plain\b/i);
    const policy = await response.text();
    expect(policy).toMatch(/^User-agent:\s*\*\s*$/im);
    expect(policy).not.toMatch(/^Disallow:\s*\/\s*$/im);
    const sitemapDirectives = policy.split(/\r?\n/)
        .map(line => line.match(/^Sitemap:\s*(\S+)\s*$/i)?.[1]).filter(Boolean);
    expect(sitemapDirectives).toEqual([`${productionRoot}sitemap.xml`]);

    const staticEntries = await readdir(new URL('../../../static/', import.meta.url), { withFileTypes: true });
    const keyFiles = staticEntries.filter(entry => entry.isFile() && /^[a-f0-9]{32}\.txt$/.test(entry.name));
    expect(keyFiles, 'Exactly one public IndexNow verification file is present').toHaveLength(1);
    const [keyFile] = keyFiles;
    if (!keyFile) throw new Error('The static IndexNow verification file is missing');
    const keyResponse = await request.get(`/${keyFile.name}`);
    expect(keyResponse.status()).toBe(200);
    expect(keyResponse.headers()['content-type']).toMatch(/^text\/plain\b/i);
    expect((await keyResponse.text()).trim()).toBe(keyFile.name.slice(0, -4));
});

test('serves a valid sitemap with only the production homepage', async ({ request }) => {
    const response = await request.get('/sitemap.xml');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/^(?:application|text)\/xml\b/i);
    const document = new DOMParser({ onError: () => { throw new Error('Invalid sitemap XML'); } })
        .parseFromString(await response.text(), 'application/xml');
    const root = document.documentElement;
    if (!root) throw new Error('The sitemap XML has no root element');
    expect(root.localName).toBe('urlset');
    expect(root.namespaceURI).toBe('http://www.sitemaps.org/schemas/sitemap/0.9');
    const locations = Array.from(document.getElementsByTagName('loc')).map(element => element.textContent);
    expect(locations).toEqual([productionRoot]);
    expect(Array.from(document.getElementsByTagName('url'))).toHaveLength(1);
});

for (const method of ['GET', 'HEAD'] as const) {
    test(`permanently redirects the compatibility entry to the homepage for ${method}`, async ({ request }) => {
        const response = await request.fetch('/tools/route-frame', { method, maxRedirects: 0 });
        expect(response.status()).toBe(308);
        expect(new URL(response.headers().location, baseURL).pathname).toBe('/');
        if (method === 'HEAD') expect(await response.body()).toHaveLength(0);
    });
}

test('returns 404 for an unknown URL instead of a successful duplicate homepage', async ({ request }) => {
    const response = await request.get('/tracebloom-seo-missing-page', { maxRedirects: 0 });
    expect(response.status()).toBe(404);
});
