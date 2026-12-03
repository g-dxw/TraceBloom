<script lang="ts" module>
	import { type VariantProps, tv } from "tailwind-variants";

	export const badgeVariants = tv({
		base: "h-5 gap-1 rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium transition-all has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&>svg]:size-3! group/badge inline-flex w-fit shrink-0 items-center justify-center overflow-hidden whitespace-nowrap focus-visible:border-ui-ring focus-visible:ring-[3px] focus-visible:ring-ui-ring/50 aria-invalid:border-ui-destructive aria-invalid:ring-ui-destructive/20  [&>svg]:pointer-events-none",
		variants: {
			variant: {
				default: "bg-ui-primary text-ui-primary-foreground [a]:hover:bg-ui-primary/80",
				secondary: "bg-ui-secondary text-ui-secondary-foreground [a]:hover:bg-ui-secondary/80",
				destructive: "bg-ui-destructive/10 [a]:hover:bg-ui-destructive/20 focus-visible:ring-ui-destructive/20  text-ui-destructive ",
				outline: "border-ui-border text-ui-foreground [a]:hover:bg-ui-muted [a]:hover:text-ui-muted-foreground",
				ghost: "hover:bg-ui-muted hover:text-ui-muted-foreground ",
				link: "text-ui-primary underline-offset-4 hover:underline",
			},
		},
		defaultVariants: {
			variant: "default",
		},
	});

	export type BadgeVariant = VariantProps<typeof badgeVariants>["variant"];
</script>

<script lang="ts">
	import { cn, type WithElementRef } from "$lib/utils.js";
	import type { HTMLAnchorAttributes } from "svelte/elements";

	let {
		ref = $bindable(null),
		href,
		class: className,
		variant = "default",
		children,
		...restProps
	}: WithElementRef<HTMLAnchorAttributes> & {
		variant?: BadgeVariant;
	} = $props();
</script>

<svelte:element
	this={href ? "a" : "span"}
	bind:this={ref}
	data-slot="badge"
	{href}
	class={cn(badgeVariants({ variant }), className)}
	{...restProps}
>
	{@render children?.()}
</svelte:element>
