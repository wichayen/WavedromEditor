/**
 * Drawing styles, embedded in every SVG so a diagram looks right wherever it ends up: a note, HTML
 * or PDF export, a copied picture. Colours follow the Obsidian theme and fall back to a light one.
 */
export const SVG_CSS = `
.wte-svg {
  --wte-fg: var(--text-normal, #222); --wte-muted: var(--text-muted, #666); --wte-bg: var(--background-primary, #fff);
  --wte-line: var(--background-modifier-border, #ddd); --wte-accent: var(--interactive-accent, #6c4fe0);
  --wte-good: color-mix(in srgb, var(--text-success, #16803c) 75%, var(--wte-fg)); --wte-bad: var(--text-error, #d02c2c);
  --wte-delay: var(--color-blue, #2463c8);
  font-family: var(--font-interface, system-ui, sans-serif); user-select: none;
}
.wte-svg text { fill: var(--wte-fg); font-size: 12px; }
.wte-svg .wte-title { text-anchor: middle; font-size: 14px; font-weight: 600; }
.wte-svg .wte-name { text-anchor: end; }
.wte-svg .wte-tick { text-anchor: middle; font-size: 10px; fill: var(--wte-muted); }
.wte-svg .wte-unit { text-anchor: end; font-size: 10px; fill: var(--wte-muted); }
.wte-svg .wte-data { text-anchor: middle; font-size: 11px; pointer-events: none; }
.wte-svg .wte-node { font-size: 10px; fill: var(--wte-delay); }
.wte-svg .wte-group-name { text-anchor: middle; font-size: 11px; }
.wte-group { fill: none; stroke: var(--wte-muted); }
.wte-grid { stroke: var(--wte-line); stroke-dasharray: 2 3; }
.wte-wave { fill: none; stroke: var(--wte-fg); stroke-width: 1.4; stroke-linejoin: round; }
.wte-weak { stroke-dasharray: 4 3; }
.wte-arrow { fill: var(--wte-fg); }
.wte-hatch { stroke: var(--wte-muted); stroke-width: 1.5; }
.wte-gap { fill: var(--wte-bg); stroke: var(--wte-fg); }
.wte-fill { fill: transparent; }
.wte-unc { fill: var(--wte-muted); fill-opacity: .45; }
.wte-c3 { fill: #e9c91a; } .wte-c4 { fill: #ee9440; } .wte-c5 { fill: #4e8fe0; } .wte-c6 { fill: #35b8c4; }
.wte-c7 { fill: #4db063; } .wte-c8 { fill: #9a6ddb; } .wte-c9 { fill: #e06aa8; }
.wte-bus:not(.wte-c2) { fill-opacity: .35; }
.wte-rel { color: var(--wte-delay); }
.wte-setup.wte-rel, .wte-hold.wte-rel { color: var(--wte-good); }
.wte-note.wte-rel { color: var(--wte-muted); }
.wte-rel.wte-bad { color: var(--wte-bad); }
.wte-line { fill: none; stroke: currentColor; stroke-width: 1.3; }
.wte-hit { fill: none; stroke: transparent; stroke-width: 9; }
.wte-hit-box { fill: transparent; }
.wte-dot { fill: currentColor; }
.wte-drop { stroke: var(--wte-accent); stroke-width: 3; }
.wte-chip { fill: var(--wte-bg); stroke: currentColor; stroke-width: .6; }
.wte-svg .wte-label { text-anchor: middle; font-size: 10px; fill: currentColor; }
`;
