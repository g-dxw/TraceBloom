export const SUPPORTED_LOCALES = ['en', 'zh'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export const defaultLocale: SupportedLocale = 'en';

export function normalizeLocale(raw: string | null | undefined): SupportedLocale {
    const base = raw?.trim().split(/[;,]/)[0]?.replace('_', '-').toLowerCase().split('-')[0];
    return base === 'zh' || base === 'en' ? base : defaultLocale;
}
