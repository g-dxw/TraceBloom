<script lang="ts">
    import { base } from '$app/paths';
    import { ArrowUpRight, Heart, MessageCircle, X } from '@lucide/svelte';
    import { _, locale } from 'svelte-i18n';
    import { Button } from '$lib/components/ui/button';
    import * as Dialog from '$lib/components/ui/dialog';
    import * as Tabs from '$lib/components/ui/tabs';

    interface Props {
        purchaseOpen?: boolean;
        medalOpen?: boolean;
        aboutOpen?: boolean;
    }

    let { purchaseOpen = $bindable(false), medalOpen = $bindable(false), aboutOpen = $bindable(false) }: Props = $props();
    const instanceId = $props.id();
    const purchaseDescriptionId = `creator-purchase-description-${instanceId}`;
    const medalDescriptionId = `creator-medal-description-${instanceId}`;
    const medalFrames = ['chongqing', 'alpine', 'unboxing', 'assembly'];
    const medalImagePath = `${base}/route-frame/creator/medal-frames`;
    const aboutDescriptionId = `creator-about-description-${instanceId}`;
    const supportHeadingId = `creator-support-heading-${instanceId}`;
    const language = $derived($locale === 'zh' ? 'zh-CN' : 'en');
</script>

{#snippet contactQr()}
    <img src={`${base}/route-frame/creator/wechat-contact-qr.png`} width="660" height="660" alt={$_('route-frame-purchase-contact-alt')} data-testid="purchase-contact-qr" decoding="async" />
{/snippet}

<Dialog.Root bind:open={purchaseOpen}>
    <Dialog.Content class="creator-dialog creator-purchase-dialog" data-testid="purchase-dialog" aria-describedby={purchaseDescriptionId} lang={language}>
        <header class="creator-dialog-header">
            <Dialog.Title>{$_('route-frame-purchase-title')}</Dialog.Title>
            <Dialog.Close>
                {#snippet child({ props })}
                    <Button {...props} variant="ghost" size="icon" class="creator-dialog-close" data-testid="purchase-dialog-close" aria-label={$_('route-frame-creator-dialog-close')}><X size={20} aria-hidden="true" /></Button>
                {/snippet}
            </Dialog.Close>
        </header>
        <div class="creator-dialog-body purchase-body">
            <span class="construction-status">{$_('route-frame-purchase-building')}</span>
            <p class="creator-description" id={purchaseDescriptionId}>{$_('route-frame-purchase-description')}</p>
            <div class="contact-intro">
                <span class="contact-icon" aria-hidden="true"><MessageCircle size={20} /></span>
                <div>
                    <h3>{$_('route-frame-purchase-contact-title')}</h3>
                    <p>{$_('route-frame-purchase-contact-note')}</p>
                </div>
            </div>
            <figure class="creator-qr contact-qr">
                {@render contactQr()}
                <figcaption>{$_('route-frame-purchase-contact-caption')}</figcaption>
            </figure>
        </div>
    </Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={medalOpen}>
    <Dialog.Content class="creator-dialog creator-medal-dialog" data-testid="medal-dialog" aria-describedby={medalDescriptionId} lang={language}>
        <header class="creator-dialog-header">
            <Dialog.Title>{$_('route-frame-medal-title')}</Dialog.Title>
            <Dialog.Close>
                {#snippet child({ props })}
                    <Button {...props} variant="ghost" size="icon" class="creator-dialog-close" data-testid="medal-dialog-close" aria-label={$_('route-frame-creator-dialog-close')}><X size={20} aria-hidden="true" /></Button>
                {/snippet}
            </Dialog.Close>
        </header>
        <div class="creator-dialog-body medal-body">
            <Tabs.Root value={medalFrames[0]} class="medal-gallery">
                <Tabs.List class="medal-thumbnails" aria-label={$_('route-frame-medal-examples')}>
                    {#each medalFrames as frame}
                        <Tabs.Trigger value={frame} class="medal-thumbnail">
                            <img src={`${medalImagePath}/${frame}.webp`} alt="" decoding="async" />
                            {$_(`route-frame-medal-${frame}`)}
                        </Tabs.Trigger>
                    {/each}
                </Tabs.List>
                {#each medalFrames as frame}
                    <Tabs.Content value={frame} class="medal-preview">
                        <img src={`${medalImagePath}/${frame}.webp`} alt={$_(`route-frame-medal-${frame}-alt`)} decoding="async" />
                    </Tabs.Content>
                {/each}
                <div class="medal-contact">
                    <div>
                        <h3><MessageCircle size={17} aria-hidden="true" />{$_('route-frame-medal-contact')}</h3>
                        <p id={medalDescriptionId}>{$_('route-frame-medal-contact-note')}</p>
                    </div>
                    {@render contactQr()}
                </div>
            </Tabs.Root>
        </div>
    </Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={aboutOpen}>
    <Dialog.Content class="creator-dialog creator-about-dialog" data-testid="about-dialog" aria-describedby={aboutDescriptionId} lang={language}>
        <header class="creator-dialog-header">
            <Dialog.Title>{$_('route-frame-about-title')}</Dialog.Title>
            <Dialog.Close>
                {#snippet child({ props })}
                    <Button {...props} variant="ghost" size="icon" class="creator-dialog-close" data-testid="about-dialog-close" aria-label={$_('route-frame-creator-dialog-close')}><X size={20} aria-hidden="true" /></Button>
                {/snippet}
            </Dialog.Close>
        </header>
        <div class="creator-dialog-body">
            <div class="author-identity">
                <span class="author-monogram" aria-hidden="true">W</span>
                <div><h3>{$_('route-frame-creator-name')} <span>/ g-dxw</span></h3><p>TraceBloom · {$_('route-frame-name')}</p></div>
            </div>
            <p class="creator-description" id={aboutDescriptionId}>{$_('route-frame-about-description')}</p>
            <nav class="creator-links" aria-label={$_('route-frame-creator-links')}>
                <a href="https://github.com/g-dxw/TraceBloom" target="_blank" rel="noopener noreferrer" aria-label={$_('route-frame-creator-project-link-label')} data-testid="creator-project-link">
                    <span><strong>TraceBloom</strong><small>{$_('route-frame-creator-project-link')}</small></span><ArrowUpRight size={19} aria-hidden="true" />
                </a>
                <a href="https://cqaiclub.online/" target="_blank" rel="noopener noreferrer" aria-label={$_('route-frame-creator-homepage-link-label')} data-testid="creator-homepage-link">
                    <span><strong>cqaiclub.online</strong><small>{$_('route-frame-creator-homepage-link')}</small></span><ArrowUpRight size={19} aria-hidden="true" />
                </a>
            </nav>
            <section class="creator-support" aria-labelledby={supportHeadingId}>
                <div class="support-intro">
                    <h3 id={supportHeadingId}><Heart size={18} aria-hidden="true" />{$_('route-frame-creator-support-title')}</h3>
                    <p>{$_('route-frame-creator-support-description')}</p>
                </div>
                <figure class="creator-qr support-qr">
                    <img src={`${base}/route-frame/creator/wechat-support.jpg`} width="1266" height="1749" alt={$_('route-frame-creator-support-alt')} data-testid="support-payment-qr" decoding="async" />
                    <figcaption>{$_('route-frame-creator-support-caption')}</figcaption>
                </figure>
            </section>
        </div>
    </Dialog.Content>
</Dialog.Root>

<style>
    :global([data-slot='dialog-content'].creator-dialog) { display: grid; grid-template-rows: auto minmax(0, 1fr); gap: 0; width: min(600px, calc(100vw - 32px)); max-width: 600px; max-height: min(88dvh, calc(100dvh - 32px - env(safe-area-inset-top) - env(safe-area-inset-bottom))); padding: 0; overflow: hidden; border: 1px solid var(--ui-border); border-radius: 18px; background: var(--ui-popover); color: var(--ui-foreground); font-family: 'IBMPlexSans', 'PingFang SC', 'Microsoft YaHei', sans-serif; }
    .creator-dialog-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 20px 20px 16px 28px; border-bottom: 1px solid var(--ui-border); }
    .creator-dialog-header :global([data-slot='dialog-title']) { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.4; }
    :global(.creator-dialog .creator-dialog-close) { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 50%; color: var(--ui-muted-foreground); }
    .creator-dialog-body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 24px 28px 28px; }
    .creator-description { margin: 0; color: var(--ui-muted-foreground); font-size: 14px; line-height: 1.85; text-wrap: pretty; }
    .construction-status { display: inline-flex; align-items: center; min-height: 30px; margin-bottom: 14px; padding: 4px 12px; border-radius: 7px; color: var(--ui-primary-text); background: var(--ui-primary-soft); font-size: 13px; font-weight: 600; }
    .contact-intro { display: flex; align-items: flex-start; gap: 12px; margin: 24px 0 20px; }
    .contact-icon { display: grid; place-items: center; flex: 0 0 40px; width: 40px; height: 40px; border-radius: 11px; color: var(--ui-primary-text); background: var(--ui-primary-soft); }
    .contact-intro h3, .author-identity h3, .support-intro h3 { margin: 0; color: var(--ui-foreground); font-size: 15px; font-weight: 600; line-height: 1.6; }
    .contact-intro p, .support-intro p { margin: 4px 0 0; color: var(--ui-muted-foreground); font-size: 13px; line-height: 1.8; }
    .creator-qr { width: 100%; margin: 0 auto; }
    .creator-qr img { display: block; width: 100%; height: auto; object-fit: contain; border-radius: 12px; background: white; }
    .contact-qr { max-width: 300px; }
    .creator-qr figcaption { margin-top: 12px; color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; text-align: center; }
    :global([data-slot='dialog-content'].creator-medal-dialog) { width: min(1020px, calc(100vw - 32px)); max-width: 1020px; }
    .medal-body :global(.medal-gallery) { display: grid; grid-template-columns: minmax(0, 1fr) 264px; gap: 20px 24px; }
    .medal-body :global(.medal-preview) { position: relative; grid-area: 1 / 1 / 3 / 2; overflow: hidden; border-radius: 12px; background: #f3f0ec; }
    .medal-body :global(.medal-preview img) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
    .medal-body :global(.medal-thumbnails) { grid-column: 2; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 12px; width: 100%; height: auto; padding: 0; background: transparent; }
    .medal-body :global(.medal-thumbnail) { flex-direction: column; gap: 6px; height: auto; padding: 0; border: 0; color: var(--ui-muted-foreground); font-size: 13px; box-shadow: none; }
    .medal-body :global(.medal-thumbnail img) { width: 100%; aspect-ratio: 7 / 6; object-fit: cover; border-radius: 9px; }
    .medal-body :global(.medal-thumbnail:hover), .medal-body :global(.medal-thumbnail[aria-selected='true']) { color: var(--ui-primary-text); }
    .medal-body :global(.medal-thumbnail[aria-selected='true'] img) { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
    .medal-contact { grid-column: 2; display: flex; align-items: center; justify-content: space-between; gap: 10px; border-top: 1px solid var(--ui-border); padding-top: 16px; }
    .medal-contact h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 14px; font-weight: 600; }
    .medal-contact h3 :global(svg) { flex-shrink: 0; color: var(--ui-primary-text); }
    .medal-contact p { margin: 6px 0 0; font-size: 13px; line-height: 1.7; color: var(--ui-muted-foreground); }
    .medal-contact img { flex: none; width: 132px; height: auto; }
    .author-identity { display: flex; align-items: center; gap: 14px; margin-bottom: 20px; }
    .author-monogram { display: grid; place-items: center; flex: 0 0 52px; width: 52px; height: 52px; border: 1px solid var(--ui-border); border-radius: 15px; color: var(--ui-primary-text); background: var(--ui-primary-soft); font-size: 24px; font-weight: 600; }
    .author-identity h3 { font-size: 19px; }
    .author-identity h3 span { color: var(--ui-muted-foreground); font-size: 14px; font-weight: 400; }
    .author-identity p { margin: 3px 0 0; color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.5; }
    .creator-links { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 20px; }
    .creator-links a { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; min-height: 72px; padding: 12px 14px; border: 1px solid var(--ui-border); border-radius: 11px; color: var(--ui-foreground); text-decoration: none; transition: background-color 150ms, border-color 150ms; }
    .creator-links a:hover { border-color: var(--ui-primary); background: var(--ui-primary-soft); }
    .creator-links a:focus-visible { outline: 2px solid var(--ui-ring); outline-offset: 3px; }
    .creator-links a strong, .creator-links a small { display: block; }
    .creator-links a strong { font-size: 14px; font-weight: 600; }
    .creator-links a small { margin-top: 3px; color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.5; }
    .creator-links a :global(svg) { flex-shrink: 0; color: var(--ui-muted-foreground); }
    .creator-support { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 220px); align-items: start; gap: 24px; margin-top: 28px; padding-top: 24px; border-top: 1px solid var(--ui-border); }
    .support-intro h3 { display: flex; align-items: center; gap: 8px; }
    .support-intro h3 :global(svg) { color: var(--ui-primary-text); }
    .support-qr { max-width: 256px; }
    @media (min-width: 701px) and (max-height: 680px) {
        .medal-body { padding-block: 16px; }
        .medal-body :global(.medal-thumbnail img) { aspect-ratio: 5 / 3; }
        .medal-contact { padding-top: 10px; }
        .medal-contact img { width: 112px; }
    }
    @media (max-width: 700px) {
        :global([data-slot='dialog-content'].creator-medal-dialog) { max-width: 600px; }
        .medal-body { padding: 16px; }
        .medal-body :global(.medal-gallery) { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(180px, min(84vw, 46dvh)) auto auto; gap: 16px; height: 100%; }
        .medal-body :global(.medal-preview) { grid-area: 1 / 1; }
        .medal-body :global(.medal-thumbnails) { grid-column: 1; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
        .medal-body :global(.medal-thumbnail) { font-size: 12px; }
        .medal-body :global(.medal-thumbnail img) { aspect-ratio: 5 / 4; }
        .medal-contact { grid-column: 1; padding-top: 10px; }
        .medal-contact img { width: 112px; }
    }
    @media (max-width: 520px) {
        .creator-dialog-header { gap: 12px; padding: 14px 12px 12px 20px; }
        .creator-dialog-header :global([data-slot='dialog-title']) { font-size: 19px; }
        .creator-dialog-body:not(.medal-body) { padding: 20px; }
        .creator-links { grid-template-columns: 1fr; gap: 10px; }
        .creator-links a { min-height: 64px; }
        .creator-support { grid-template-columns: 1fr; gap: 20px; }
        .contact-qr { max-width: 280px; }
    }
    @media (max-width: 360px) {
        .medal-body :global(.medal-gallery) { gap: 12px; }
        .medal-body :global(.medal-thumbnail) { font-size: 11px; }
        .medal-contact img { width: 100px; }
    }
    @media (prefers-reduced-motion: reduce) { .creator-links a { transition: none; } }
</style>
