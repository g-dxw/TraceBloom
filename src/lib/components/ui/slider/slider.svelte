<script lang="ts">
	import { Slider as SliderPrimitive } from "bits-ui";
	import { cn, type WithoutChildrenOrChild } from "$lib/utils.js";

	let {
		ref = $bindable(null),
		value = $bindable(),
		orientation = "horizontal",
		class: className,
		thumbProps,
		...restProps
	}: WithoutChildrenOrChild<SliderPrimitive.RootProps> & {
		/** Labels and stable selectors belong to the focusable thumb. */
		thumbProps?: Omit<WithoutChildrenOrChild<SliderPrimitive.ThumbProps>, "index"> & {
			"data-testid"?: string;
		};
	} = $props();
</script>

<!--
Discriminated Unions + Destructing (required for bindable) do not
get along, so we shut typescript up by casting `value` to `never`.
-->
<SliderPrimitive.Root
	bind:ref
	bind:value={value as never}
	data-slot="slider"
	{orientation}
	class={cn(
		"data-[orientation=vertical]:min-h-40 relative flex w-full touch-none items-center select-none data-disabled:opacity-50 data-[orientation=vertical]:h-full data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col",
		className
	)}
	{...restProps}
>
	{#snippet children({ thumbItems })}
		<span
			data-slot="slider-track"
			data-orientation={orientation}
			class={cn(
				"bg-ui-muted rounded-full data-[orientation=horizontal]:h-1 data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-1 relative grow overflow-hidden data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full"
			)}
		>
			<SliderPrimitive.Range
				data-slot="slider-range"
				class={cn(
					"bg-ui-primary absolute select-none data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full"
				)}
			/>
		</span>
		{#each thumbItems as thumb (thumb.index)}
			<SliderPrimitive.Thumb
				{...thumbProps}
				data-slot="slider-thumb"
				index={thumb.index}
				class={cn("relative block size-11 shrink-0 touch-none select-none outline-none before:absolute before:top-1/2 before:left-1/2 before:size-3 before:-translate-1/2 before:rounded-full before:border before:border-ui-ring before:bg-white before:ring-ui-ring/50 before:transition-[color,box-shadow] hover:before:ring-3 focus-visible:before:ring-3 active:before:ring-3 disabled:pointer-events-none disabled:opacity-50", thumbProps?.class)}
			/>
		{/each}
	{/snippet}
</SliderPrimitive.Root>
