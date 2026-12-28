// Mermaid colours from the app's colour tokens (S14, S08-07). Mermaid's `base` theme is the one meant to be customised:
// it derives every other colour (secondary fills, pie slices, git branches, journey sections) from the few given here.
// The node fill is a tint of the accent (`--diagram-fill`), so the derived colours stay colourful.

export type DiagramTheme = "light" | "dark";

/** Mermaid theme variable <- colour token (without the leading `--`). */
const FROM_TOKENS: [string, string][] = [
  ["background", "bg"],
  ["primaryColor", "diagram-fill"],
  ["primaryBorderColor", "accent"],
  ["primaryTextColor", "fg"],
  ["secondaryBorderColor", "border"],
  ["tertiaryBorderColor", "border"],
  ["lineColor", "fg-muted"],
  ["textColor", "fg"],
  ["titleColor", "fg"],
  ["edgeLabelBackground", "bg"],
  ["clusterBorder", "border"],
  ["noteBkgColor", "bg-chrome"],
  ["noteTextColor", "fg"],
  ["noteBorderColor", "border"],
  // Pie charts: Mermaid draws black slice edges by default, which vanish in the dark theme.
  ["pieStrokeColor", "bg"],
  ["pieOuterStrokeColor", "border"],
  ["pieTitleTextColor", "fg"],
  ["pieSectionTextColor", "fg"],
  ["pieLegendTextColor", "fg"],
  ["fontFamily", "font-body"],
];

/** The tokens the diagrams use (export reads `bg` for the background too). */
export const DIAGRAM_TOKENS = [...new Set(FROM_TOKENS.map(([, t]) => t))];

/** Mermaid `themeVariables` from a token reader. Tokens that read empty are left to Mermaid's defaults. */
export function mermaidThemeVariables(token: (name: string) => string, dark: boolean): Record<string, string | boolean> {
  const vars: Record<string, string | boolean> = { darkMode: dark };
  for (const [v, t] of FROM_TOKENS) {
    const value = token(t).trim();
    if (value) vars[v] = value;
  }
  return vars;
}

/**
 * The token values of `theme`. When it is not the theme on screen (the light copy made for print in the dark theme),
 * `data-theme` is switched for one synchronous style read and put back at once: no frame is painted in between.
 */
export function readTokens(theme: DiagramTheme, names: readonly string[] = DIAGRAM_TOKENS, root: HTMLElement = document.documentElement): Record<string, string> {
  const before = root.dataset.theme;
  const flip = before !== theme;
  if (flip) root.dataset.theme = theme;
  try {
    const cs = getComputedStyle(root);
    const out: Record<string, string> = {};
    for (const n of names) out[n] = cs.getPropertyValue(`--${n}`).trim();
    return out;
  } finally {
    if (flip) {
      if (before === undefined) delete root.dataset.theme;
      else root.dataset.theme = before;
    }
  }
}

/** The Mermaid configuration for a theme; `htmlLabels: false` gives plain SVG text (for files). */
export function mermaidConfig(theme: DiagramTheme, htmlLabels: boolean, tokens: Record<string, string> = readTokens(theme)) {
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    theme: "base" as const,
    themeVariables: mermaidThemeVariables((n) => tokens[n] ?? "", theme === "dark"),
    htmlLabels,
    suppressErrorRendering: true,
  };
}
