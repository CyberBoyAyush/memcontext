# AGENTS.md - Website (apps/website)

## Website Security Headers

Configure baseline security headers for the public website in `apps/website/next.config.ts`. Disable Next.js `X-Powered-By` with `poweredByHeader: false` and set `Strict-Transport-Security`, `X-Frame-Options`, and `X-Content-Type-Options` alongside the existing CSP.

## Website Isometric Diagram Aesthetic

Isometric/layered SVG diagrams on the marketing website (e.g. `apps/website/components/context-vault.tsx`, `hero-memory-tower.tsx`) follow a shared visual language: a warm brand ramp (BRAND `#A9432A`, BRAND_HI `#D96B3F`, hot highlight `#FFE4D6`) with multi-tone per-face shading (top lightest / left darkest / right mid) so slabs read as solid 3D material rather than flat outlines. Faces must be opaque solid fills (not low-opacity tints) so stacked layers occlude what's behind them. Add bright accent micro-elements with the brand colors — glowing live core dots, expanding dashed pulse rings, brand-lit "active" signal paths/blocks, and animated opacity pulses — to give the scene life. Status pip colors: green `#22c55e`, amber `#f59e0b`, blue `#3b82f6`.
