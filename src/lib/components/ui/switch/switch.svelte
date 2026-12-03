<script lang="ts">
	import { Switch as SwitchPrimitive } from "bits-ui";
	import { cn, type WithoutChildrenOrChild } from "$lib/utils.js";

	let {
		ref = $bindable(null),
		class: className,
		checked = $bindable(false),
		size = "default",
		...restProps
	}: WithoutChildrenOrChild<SwitchPrimitive.RootProps> & {
		size?: "sm" | "default";
	} = $props();
</script>

<SwitchPrimitive.Root
	bind:ref
	bind:checked
	data-slot="switch"
	data-size={size}
	class={cn(
		"focus-visible:ring-ui-ring/50 aria-invalid:ring-ui-destructive/20 shrink-0 rounded-full border-0 bg-transparent p-0 focus-visible:ring-3 aria-invalid:ring-3 group-has-[:focus-visible]/field-label:ring-0 data-[size=default]:h-[18.4px] data-[size=default]:w-[32px] data-[size=sm]:h-[14px] data-[size=sm]:w-[24px] peer group/switch relative inline-flex items-center justify-center transition-all outline-none data-disabled:cursor-not-allowed data-disabled:opacity-50",
		className
	)}
	{...restProps}
>
	<span
		data-slot="switch-track"
		class="pointer-events-none inline-flex shrink-0 items-center rounded-full border border-transparent transition-colors group-data-[size=default]/switch:h-[18.4px] group-data-[size=default]/switch:w-[32px] group-data-[size=sm]/switch:h-[14px] group-data-[size=sm]/switch:w-[24px] group-data-[state=checked]/switch:bg-ui-primary group-data-[state=unchecked]/switch:bg-ui-input group-aria-invalid/switch:border-ui-destructive"
	>
		<SwitchPrimitive.Thumb
			data-slot="switch-thumb"
			class={cn(
				"bg-ui-background rounded-full group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-[state=checked]:translate-x-[calc(100%_-_2px)] group-data-[size=sm]/switch:data-[state=checked]:translate-x-[calc(100%_-_2px)] group-data-[size=default]/switch:data-[state=unchecked]:translate-x-0 group-data-[size=sm]/switch:data-[state=unchecked]:translate-x-0 pointer-events-none block ring-0 transition-transform",
				"rtl:data-[state=checked]:translate-x-[calc(-100%)]"
			)}
		/>
	</span>
</SwitchPrimitive.Root>
