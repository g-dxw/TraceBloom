<script lang="ts">
    import '../css/app.css';
    import { locale } from 'svelte-i18n';
    import type { Snippet } from 'svelte';

    let { children }: { children?: Snippet } = $props();

    $effect(() => {
        document.documentElement.lang = $locale === 'zh' ? 'zh-CN' : 'en';
    });
</script>

{@render children?.()}
