import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ command }) => ({
    plugins: [tailwindcss(), sveltekit()],
    test: { include: ['src/**/*.{test,spec}.{js,ts}'] },
    // Bundle dependencies for the standalone runtime; let Node load CommonJS in development.
    ssr: { noExternal: command === 'build' ? true : ['three'] },
}));
