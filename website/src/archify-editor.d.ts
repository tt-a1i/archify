declare module 'virtual:archify-svg-theme' {
  export const ARCHIFY_THEMES: string[];
  export const ARCHIFY_PRESETS: string[];
  export const ARCHIFY_STAGE_CSS: string;
  export const ARCHIFY_STANDALONE_SVG_CSS: string;
  export const ARCHIFY_THEME_VARIABLES: Record<string, Record<string, Record<string, string>>>;
}

declare module '../lib/mermaid-to-archify.mjs' {
  export const SUPPORTED_MERMAID_TYPES: readonly string[];
  export function parseMermaidToArchify(source: string, options?: { title?: string }): any;
}

declare module '../lib/mermaid-presets.mjs' {
  export interface MermaidPreset {
    id: string;
    diagramType: 'workflow' | 'sequence' | 'lifecycle';
    labelEn: string;
    labelZh: string;
    descEn: string;
    descZh: string;
    code: string;
  }
  export const MERMAID_PRESETS: MermaidPreset[];
}

declare module '../lib/archify-browser-engine.mjs' {
  export const ARCHIFY_THEMES: string[];
  export const ARCHIFY_PRESETS: string[];
  export const ARCHIFY_STAGE_CSS: string;
  export const ARCHIFY_THEME_VARIABLES: Record<string, Record<string, Record<string, string>>>;
  export const HAND_DRAWN_PRESETS: readonly string[];
  export function renderArchifyDiagram(
    diagram: any,
    options?: { theme?: 'dark' | 'light'; preset?: string; locale?: 'en' | 'zh' },
  ): { svg: string; receipt: any; diagram: any };
  export function buildStandaloneSvg(
    svgElementOrMarkup: SVGSVGElement | string,
    options?: { theme?: 'dark' | 'light'; preset?: string },
  ): string;
  export function exportDiagramToExcalidraw(
    svgElement: SVGSVGElement,
    options?: { theme?: 'dark' | 'light'; preset?: string },
  ): any;
}
