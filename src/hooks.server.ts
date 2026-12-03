import type { Handle } from '@sveltejs/kit';
import { LOCALE_COOKIE_NAME, resolveLocalePreference } from '$lib/i18n/preference';

export const handle: Handle = ({ event, resolve }) => {
    const language = resolveLocalePreference(
        event.cookies.get(LOCALE_COOKIE_NAME), event.request.headers.get('accept-language'),
    );
    return resolve(event, {
        transformPageChunk: ({ html }) => html.replace(
            '<html lang="zh-CN">', `<html lang="${language === 'zh' ? 'zh-CN' : 'en'}">`,
        ),
    });
};
