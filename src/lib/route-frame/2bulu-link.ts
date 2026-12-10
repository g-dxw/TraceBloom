const TRACK_PATHS = new Set([
    '/share/share_track.htm',
    '/track/track_detail.htm',
    '/track/track_detail_app.htm',
]);

/** Extract a public track link from a URL or the text copied by 2bulu's share action. */
export function parse2buluTrackLink(input: string): string | null {
    if (!input || input.length > 8_192) return null;
    const links = input.match(/https?:\/\/[^\s<>"'`，。！？；、（）【】]+/gi) ?? [];
    for (const link of links) {
        try {
            // Public share links have a deliberately small grammar. Avoid DOM URL
            // constructors so the identical validator also runs inside WeChat.
            const source = link.replace(/[),;.!?]+$/, '');
            const parts = source.match(/^https?:\/\/(2bulu\.com|www\.2bulu\.com)(\/[^?#]*)?(?:\?([^#]*))?(?:#.*)?$/i);
            if (!parts || /[\\\s]/.test(source) || /%(?![\da-f]{2})/i.test(source)) continue;
            const host = parts[1].toLowerCase(), pathname = parts[2] ?? '/';
            const pathId = /^\/track\/t-[\w%+=.-]{1,512}\.htm$/.test(pathname);
            if (!pathId && !TRACK_PATHS.has(pathname)) continue;
            const values = new Map<string, string[]>();
            for (const entry of (parts[3] ?? '').split('&')) {
                const delimiter = entry.indexOf('=');
                const rawKey = delimiter < 0 ? entry : entry.slice(0, delimiter);
                let key: string;
                try { key = decodeURIComponent(rawKey.replace(/\+/g, ' ')); }
                catch { continue; }
                if (key !== 'trackId' && key !== 'trackIdStr') continue;
                // Base64 trackId/trackIdStr values can contain literal '+' characters; do not turn them into spaces.
                const value = decodeURIComponent(delimiter < 0 ? '' : entry.slice(delimiter + 1));
                values.set(key, [...(values.get(key) ?? []), value]);
            }
            const ids: string[] = [];
            let invalidId = false;
            for (const key of ['trackId', 'trackIdStr']) {
                const entries = values.get(key) ?? [];
                if (entries.length > 1) { invalidId = true; break; }
                const value = entries[0];
                if (value !== undefined) {
                    if (!/^[\w+/%=-]{1,512}$/.test(value)) { invalidId = true; break; }
                    ids.push(`${key}=${encodeURIComponent(value)}`);
                }
            }
            if (invalidId || (!pathId && ids.length === 0)) continue;
            return `https://${host}${pathname}${ids.length ? `?${ids.join('&')}` : ''}`;
        } catch {
            // Other URLs in a copied share message may not be track links.
        }
    }
    return null;
}
