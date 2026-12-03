import { addMessages, init } from 'svelte-i18n';
import en from './locales/en.json';
import zh from './locales/zh.json';
import { defaultLocale } from './locales';

// Both compact catalogs are ready before either the server or browser renders.
addMessages('en', en);
addMessages('zh', zh);

init({
    fallbackLocale: defaultLocale,
    initialLocale: defaultLocale,
    formats: {
        date: { monthName: { month: 'long' } },
        number: {},
        time: {},
    },
});
