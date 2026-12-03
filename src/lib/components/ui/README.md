# shadcn-svelte controls

These owned components were installed from the official `nova` registry with
`shadcn-svelte@1.8.2 add` on 2026-12-03. The CLI also supplied `$lib/utils.ts`.

Local integration changes:

- Semantic colors use `ui-*` utilities and `--ui-*` values from `css/shadcn.css`.
- The `.route-frame-ui` boundary owns the light palette; global site RGB tokens
  and dark-mode classes are not component dependencies.
- Accordion animations have `ui-` names to avoid global token collisions.
- Slider exposes `thumbProps` for labels and stable selectors, and its focusable
  thumb is 44px with a small visual marker.

Keep portal content under `.route-frame-ui` with Bits UI `BitsConfig.defaultPortalTo`
or the content wrapper's `portalProps.to`. Reapply these changes after regenerating
components; do not run CLI initialization against the site's global stylesheet.
