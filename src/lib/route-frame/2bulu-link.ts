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
            const url = new URL(link.replace(/[),;.!?]+$/, ''));
            if (!['http:', 'https:'].includes(url.protocol)
                || !['2bulu.com', 'www.2bulu.com'].includes(url.hostname)
                || url.username || url.password || url.port
                || /%(?![\da-f]{2})/i.test(url.href)) continue;
            const pathId = /^\/track\/t-[\w%+=.-]{1,512}\.htm$/.test(url.pathname);
            if (!pathId && !TRACK_PATHS.has(url.pathname)) continue;
            const ids = new URLSearchParams();
            let invalidId = false;
            for (const key of ['trackId', 'trackIdStr']) {
                const values = url.searchParams.getAll(key);
                if (values.length > 1) { invalidId = true; break; }
                const value = values[0];
                if (value !== undefined) {
                    if (!/^[\w+/%=-]{1,512}$/.test(value)) { invalidId = true; break; }
                    ids.set(key, value);
                }
            }
            if (invalidId || (!pathId && ids.size === 0)) continue;
            url.protocol = 'https:';
            url.hash = '';
            url.search = ids.toString();
            return url.href;
        } catch {
            // Other URLs in a copied share message may not be track links.
        }
    }
    return null;
}
