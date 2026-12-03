<script lang="ts">
    import { X } from '@lucide/svelte';
    import { _, locale } from 'svelte-i18n';
    import { Button } from '$lib/components/ui/button';
    import * as Dialog from '$lib/components/ui/dialog';

    let { image = $bindable(null), returnFocus }: { image?: { src: string; fileName: string } | null; returnFocus?: HTMLElement } = $props();
    const instanceId = $props.id();
    const descriptionId = `save-image-description-${instanceId}`;
</script>

<Dialog.Root open={image !== null} onOpenChange={(open) => { if (!open) image = null; }}>
    <Dialog.Content class="save-image-dialog" data-testid="save-image-dialog" aria-describedby={descriptionId} lang={$locale === 'zh' ? 'zh-CN' : 'en'} onCloseAutoFocus={(event) => { if (returnFocus?.isConnected) { event.preventDefault(); returnFocus.focus(); } }}>
        <header class="save-image-header">
            <Dialog.Title>{$_('route-frame-save-image-title')}</Dialog.Title>
            <Dialog.Close>
                {#snippet child({ props })}
                    <Button {...props} variant="ghost" size="icon" class="save-image-close" data-testid="save-image-close" aria-label={$_('route-frame-save-image-close')}><X size={20} aria-hidden="true" /></Button>
                {/snippet}
            </Dialog.Close>
        </header>
        <div class="save-image-body">
            <p id={descriptionId} class="save-image-instruction">{$_('route-frame-save-image-help')}</p>
            {#if image}
                <figure class="save-image-figure">
                    <img src={image.src} alt={$_('route-frame-save-image-alt')} data-testid="save-image-preview" decoding="async" />
                    <figcaption>{image.fileName}</figcaption>
                </figure>
            {/if}
            <p class="save-image-fallback">{$_('route-frame-save-image-browser')}</p>
        </div>
    </Dialog.Content>
</Dialog.Root>

<style>
    :global([data-slot='dialog-content'].save-image-dialog) { display: grid; grid-template-rows: auto minmax(0, 1fr); gap: 0; width: min(600px, calc(100vw - 24px)); max-width: 600px; max-height: calc(100dvh - 32px - env(safe-area-inset-top) - env(safe-area-inset-bottom)); padding: 0; overflow: hidden; border: 1px solid var(--ui-border); border-radius: 18px; background: var(--ui-popover); color: var(--ui-foreground); font-family: 'IBMPlexSans', 'PingFang SC', 'Microsoft YaHei', sans-serif; }
    .save-image-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 16px 12px 24px; border-bottom: 1px solid var(--ui-border); }
    .save-image-header :global([data-slot='dialog-title']) { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.4; }
    :global(.save-image-dialog .save-image-close) { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 50%; color: var(--ui-muted-foreground); }
    .save-image-body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 20px 24px 24px; }
    .save-image-instruction { margin: 0 0 16px; color: var(--ui-foreground); font-size: 15px; line-height: 1.75; }
    .save-image-figure { margin: 0; }
    .save-image-figure img { display: block; width: auto; height: auto; max-width: 100%; max-height: 60dvh; margin-inline: auto; object-fit: contain; -webkit-touch-callout: default; user-select: auto; -webkit-user-select: auto; }
    .save-image-figure figcaption { margin-top: 10px; overflow-wrap: anywhere; color: var(--ui-muted-foreground); text-align: center; font-size: 12px; line-height: 1.6; }
    .save-image-fallback { margin: 16px 0 0; color: var(--ui-muted-foreground); font-size: 13px; line-height: 1.75; }
    @media (max-width: 520px) {
        .save-image-header { padding: 12px 12px 12px 20px; }
        .save-image-body { padding: 16px 20px 20px; }
    }
</style>
