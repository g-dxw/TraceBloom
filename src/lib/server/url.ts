import { env as privateEnv } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';

/** Normalize only the independently configured geocoding service URL. */
export function normalizeBaseUrl(url: string): string {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return '';
    return /^https?:\/\//i.test(trimmedUrl) ? trimmedUrl : `https://${trimmedUrl}`;
}

export function resolveBaseUrl(key: 'NOMINATIM_URL', fallback = ''): string {
    const rawUrl = privateEnv[key] ?? publicEnv[`PUBLIC_${key}`] ?? fallback;
    return normalizeBaseUrl(rawUrl);
}
