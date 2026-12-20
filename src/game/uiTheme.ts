/** Shared ASKA UI kit tokens and locally bundled typography. */
export const UI_THEME_STYLE_ID = 'aska-ui-theme';
export const UI_ICON_GRID = 20;
export const UI_ICON_SCALE = 2;
export const UI_ICON_SIZE = UI_ICON_GRID * UI_ICON_SCALE;

/** Single source of truth for the six biome families and loading-map legend. */
export const UI_BIOME_COLORS = {
  temperate: '#77c45a', taiga: '#4a746a', desert: '#d9a85a', savanna: '#b8a066',
  asian: '#84c981', rainbow: '#b58ad8', stone: '#788280', snow: '#e8eef2',
  sand: '#e7c682', water: '#5e97b4',
} as const;

/** Canvas-only loading-grain palette; mirrored into CSS custom properties below. */
export const UI_LOADING_COLORS = {
  canvas: '#0b1117', panel: '#141d25', panelEdge: '#283540', staging: '#202b34',
  text: '#a7b8c3', muted: '#8c9aa4', accent: '#f2d97b', applied: '#e8f2c6',
  failed: '#ff7183', pending: '#65717a', shimmer: 'rgba(255,255,255,0.5)',
  stream: 'rgba(255,255,255,0.26)', shadow: 'rgba(18,22,25,0.38)',
  appliedShimmer: 'rgba(255,255,255,0.4)',
} as const;

export const UI_THEME_CSS = /* css */ `
@font-face {
  font-family: 'Handjet';
  src: url('/fonts/handjet.ttf') format('truetype');
  font-display: swap;
  font-weight: 100 900;
}
@font-face {
  font-family: 'PS2P';
  src: url('/fonts/press-start-2p.ttf') format('truetype');
  font-display: swap;
}
:root {
  color-scheme: dark;
  --ui-font-body: 'Handjet', ui-monospace, monospace;
  --ui-font-display: 'PS2P', 'Handjet', ui-monospace, monospace;
  --ui-font-numeric: 'Handjet', ui-monospace, monospace;

  --ui-bg: #0a0e13;
  --ui-surface: rgba(12, 17, 23, 0.94);
  --ui-surface-raised: #141b23;
  --ui-surface-input: #0b1016;
  --ui-menu-scrim: rgba(8, 11, 16, 0.64);
  --ui-dialog-scrim: rgba(4, 7, 13, 0.76);
  --ui-border: #2b3746;
  --ui-border-strong: #0b1118;
  --ui-outline: #9fd4ff;
  --ui-text: #e8eef5;
  --ui-text-strong: #f0e9da;
  --ui-text-muted: #8ea3b8;
  --ui-text-subtle: #7f93a8;
  --ui-accent: #f2d97b;
  --ui-accent-bright: #ffd75e;
  --ui-accent-blue: #9fd4ff;
  --ui-success: #7fd07b;
  --ui-success-deep: #3a7233;
  --ui-danger: #ff6b72;
  --ui-danger-deep: #70332f;
  --ui-disabled: #66717d;
  --ui-selected: #3b6f8f;
  --ui-slider-track: #1b232c;
  --ui-slider-thumb: #7fb3d5;
  --ui-button-blue-start: #3b6f8f;
  --ui-button-blue-mid: #2c5470;
  --ui-button-blue-end: #234460;
  --ui-button-green-start: #4f8f46;
  --ui-button-green-mid: var(--ui-success-deep);
  --ui-button-green-end: #2c5a27;
  --ui-button-red-start: #8f4746;
  --ui-button-red-mid: var(--ui-danger-deep);
  --ui-button-red-end: #5a2724;
  --ui-button-shadow: #0b1118;
  --ui-button-ghost-start: #2a3440;
  --ui-button-ghost-end: #1e2630;
  --ui-button-inset: rgba(255,255,255,.22);
  --ui-button-inset-dark: rgba(0,0,0,.35);
  --ui-text-shadow: 2px 2px 0 rgba(0,0,0,.4);
  --ui-loadbar-bg-shadow: rgba(7,10,14,.85);
  --ui-loadbar-fill-start: #4f8f46;
  --ui-loadbar-fill-end: #7fd07b;
  --ui-slot-active-shadow: rgba(255,215,94,.35);
  --ui-slot-border: rgba(255,255,255,.22);
  --ui-slot-highlight: rgba(255,215,94,.5);
  --ui-dialog-border: rgba(242,217,123,.55);
  --ui-dialog-border-subtle: rgba(242,217,123,.35);
  --ui-help-note: #9fe870;
  --ui-slot-fill: rgba(255, 255, 255, 0.05);
  --ui-slot-hover: rgba(255, 215, 94, 0.12);
  --ui-shadow: rgba(0, 0, 0, 0.6);
  --ui-shadow-soft: rgba(0, 0, 0, 0.32);
  --ui-shadow-panel: rgba(0, 0, 0, 0.48);
  --ui-shadow-help: rgba(0, 0, 0, 0.55);
  --ui-title-shadow: #1b1206;
  --ui-title-glow: rgba(242, 217, 123, 0.25);
  --ui-row-divider: rgba(120, 150, 180, 0.18);
  --ui-loading-panel-border: rgba(242, 217, 123, 0.32);
  --ui-loading-panel-bg: rgba(10, 14, 19, 0.84);
  --ui-loading-panel-shadow: rgba(0, 0, 0, 0.48);
  --ui-loading-counter-border: rgba(150, 170, 190, 0.18);
  --ui-loading-map-border: rgba(130, 151, 169, 0.28);
  --ui-loading-map-bg: rgba(19, 25, 31, 0.82);
  --ui-loading-canvas-border: rgba(130, 151, 169, 0.34);
  --ui-loading-legend-border: rgba(255, 255, 255, 0.35);
  --ui-loading-divider: rgba(150, 170, 190, 0.16);
  --ui-loading-state-pending: #9aa7b2;
  --ui-loading-state-applied-bg: #26321f;
  --ui-loading-state-applied-border: #a7df7d;
  --ui-loading-state-applied-text: #e9f6c1;
  --ui-loading-state-failed-bg: #622a36;
  --ui-loading-state-failed-border: #ff7183;
  --ui-loading-state-failed-base: #191d23;
  --ui-body-bg: var(--ui-bg);
  --ui-success-border: rgba(127, 208, 123, 0.32);
  --ui-strong-border: rgba(240, 233, 218, 0.22);
  --ui-accent-outline: rgba(242, 217, 123, 0.42);
  --ui-overlay-surface: rgba(8, 12, 17, 0.82);
  --ui-overlay-chip: rgba(255, 255, 255, 0.08);
  --ui-progress-track: rgba(0, 0, 0, 0.7);
  --ui-progress-track-strong: rgba(0, 0, 0, 0.55);
  --ui-danger-fill-start: #a71d37;
  --ui-warning-border: rgba(255, 184, 83, 0.58);
  --ui-warning-surface: rgba(18, 12, 10, 0.88);
  --ui-warning-text: #ffe2ad;
  --ui-warning-text-active: #fff0bd;
  --ui-warning-border-active: #ff9b44;
  --ui-warning-fill: #ffb14e;
  --ui-accent-divider: rgba(255, 215, 94, 0.22);
  --ui-accent-divider-soft: rgba(255, 215, 94, 0.25);
  --ui-slot-border-subtle: rgba(255, 255, 255, 0.16);
  --ui-slot-active-fill: rgba(255, 215, 94, 0.2);
  --ui-result-border: rgba(255, 215, 94, 0.4);
  --ui-result-fill: rgba(255, 215, 94, 0.14);
  --ui-accent-arrow: rgba(255, 215, 94, 0.75);
  --ui-furnace-progress-start: #b7642d;
  --ui-furnace-fuel-fill: #e97835;
  --ui-durability-good: #4caf50;
  --ui-durability-hue: 120;
  --ui-durability-saturation: 85%;
  --ui-durability-lightness: 46%;
  --ui-color-white: #fff;
  --ui-color-black: #000;
  --ui-biome-temperate: ${UI_BIOME_COLORS.temperate};
  --ui-biome-taiga: ${UI_BIOME_COLORS.taiga};
  --ui-biome-desert: ${UI_BIOME_COLORS.desert};
  --ui-biome-savanna: ${UI_BIOME_COLORS.savanna};
  --ui-biome-asian: ${UI_BIOME_COLORS.asian};
  --ui-biome-rainbow: ${UI_BIOME_COLORS.rainbow};
  --ui-biome-stone: ${UI_BIOME_COLORS.stone};
  --ui-biome-snow: ${UI_BIOME_COLORS.snow};
  --ui-biome-sand: ${UI_BIOME_COLORS.sand};
  --ui-biome-water: ${UI_BIOME_COLORS.water};
  --ui-loading-canvas: ${UI_LOADING_COLORS.canvas};
  --ui-loading-panel: ${UI_LOADING_COLORS.panel};
  --ui-loading-panel-edge: ${UI_LOADING_COLORS.panelEdge};
  --ui-loading-staging: ${UI_LOADING_COLORS.staging};
  --ui-loading-text: ${UI_LOADING_COLORS.text};
  --ui-loading-muted: ${UI_LOADING_COLORS.muted};
  --ui-loading-accent: ${UI_LOADING_COLORS.accent};
  --ui-loading-applied: ${UI_LOADING_COLORS.applied};
  --ui-loading-failed: ${UI_LOADING_COLORS.failed};
  --ui-loading-pending: ${UI_LOADING_COLORS.pending};
  --ui-loading-shimmer: ${UI_LOADING_COLORS.shimmer};
  --ui-loading-stream: ${UI_LOADING_COLORS.stream};
  --ui-loading-shadow: ${UI_LOADING_COLORS.shadow};
  --ui-loading-applied-shimmer: ${UI_LOADING_COLORS.appliedShimmer};
  --ui-button-inset-soft: rgba(255, 255, 255, 0.1);
  --ui-inventory-scrim: rgba(4, 6, 10, 0.55);
  --ui-border-contrast: rgba(255, 255, 255, 0.35);
  --ui-meter-dark: rgba(8, 10, 16, 0.7);
  --ui-durability-track: rgba(0, 0, 0, 0.65);
  --ui-shadow-popup: rgba(0, 0, 0, 0.35);
  --ui-furnace-border: rgba(255, 215, 94, 0.28);

  --ui-space-1: 4px;
  --ui-space-2: 8px;
  --ui-space-3: 12px;
  --ui-space-4: 16px;
  --ui-space-5: 24px;
  --ui-radius-none: 0px;
  --ui-radius-sm: 3px;
  --ui-radius-md: 6px;
  --ui-radius-lg: 10px;
  --ui-border-thin: 1px;
  --ui-border-pixel: 2px;
  --ui-slot-size: 54px;
  --ui-hotbar-slot-width: 52px;
  --ui-hotbar-slot-height: 56px;
  --ui-icon-grid: ${UI_ICON_GRID}px;
  --ui-icon-scale: ${UI_ICON_SCALE};
  --ui-icon-size: ${UI_ICON_SIZE}px;
  --ui-focus-ring: 3px solid var(--ui-outline);
  --ui-focus-offset: 2px;
}
:where(button, input, select, textarea, [role='button'], [tabindex]):focus-visible {
  outline: var(--ui-focus-ring);
  outline-offset: var(--ui-focus-offset);
}
.slot-icon, .aska-blockicon {
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    scroll-behavior: auto !important;
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
  }
}
`;

export function installUiTheme(doc: Document = document): void {
  if (doc.getElementById(UI_THEME_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = UI_THEME_STYLE_ID;
  style.textContent = UI_THEME_CSS;
  doc.head.appendChild(style);
}
