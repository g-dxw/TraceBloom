import type { LayoutServerLoad } from './$types';
import { LOCALE_COOKIE_NAME, resolveLocalePreference } from '$lib/i18n/preference';

export const load: LayoutServerLoad = ({ cookies, request }) => ({
    language: resolveLocalePreference(
        cookies.get(LOCALE_COOKIE_NAME), request.headers.get('accept-language'),
    ),
});
