import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEBSITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(WEBSITE_DIR, '..');
const ARCHIFY_RENDERERS = path.join(REPO_ROOT, 'archify', 'renderers');
const ARCHIFY_STORY = path.join(REPO_ROOT, 'archify', 'story');
const ARCHIFY_SCRIPTS = path.join(REPO_ROOT, 'archify', 'scripts');
const SHIMS_DIR = path.join(WEBSITE_DIR, 'src', 'lib', 'archify-shims');

const VIRTUAL_THEME_ID = 'virtual:archify-svg-theme';
const RESOLVED_VIRTUAL_THEME_ID = `\0${VIRTUAL_THEME_ID}`;

const NODE_SHIMS = new Map([
  ['node:async_hooks', path.join(SHIMS_DIR, 'async-hooks.mjs')],
  ['node:fs', path.join(SHIMS_DIR, 'node-fs.mjs')],
  ['node:path', path.join(SHIMS_DIR, 'node-path.mjs')],
  ['node:url', path.join(SHIMS_DIR, 'node-url.mjs')],
  ['node:crypto', path.join(SHIMS_DIR, 'node-noop.mjs')],
  ['node:net', path.join(SHIMS_DIR, 'node-noop.mjs')],
  ['node:dns/promises', path.join(SHIMS_DIR, 'node-noop.mjs')],
  ['node:http', path.join(SHIMS_DIR, 'node-noop.mjs')],
  ['node:https', path.join(SHIMS_DIR, 'node-noop.mjs')],
]);

const SHARED_SHIMS = new Map([
  [path.join(ARCHIFY_RENDERERS, 'shared', 'renderer-context.mjs'), path.join(SHIMS_DIR, 'renderer-context-browser.mjs')],
  [path.join(ARCHIFY_RENDERERS, 'shared', 'brand-marks.mjs'), path.join(SHIMS_DIR, 'brand-marks-browser.mjs')],
  [path.join(ARCHIFY_RENDERERS, 'shared', 'cli.mjs'), path.join(SHIMS_DIR, 'cli-stub.mjs')],
  [path.join(ARCHIFY_RENDERERS, 'shared', 'path-semantics.mjs'), path.join(SHIMS_DIR, 'path-semantics-stub.mjs')],
  [path.join(ARCHIFY_RENDERERS, 'shared', 'svg-bake.mjs'), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [path.join(ARCHIFY_RENDERERS, 'shared', 'svg-export.mjs'), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [path.join(ARCHIFY_RENDERERS, 'shared', 'output-path.mjs'), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [path.join(ARCHIFY_RENDERERS, 'shared', 'owned-temp-directory.mjs'), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [path.join(ARCHIFY_STORY, 'output.mjs'), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [path.join(ARCHIFY_STORY, 'vendor', 'html-parser.mjs'), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [path.join(ARCHIFY_SCRIPTS, 'check-render-output.mjs'), path.join(SHIMS_DIR, 'check-render-output-stub.mjs')],
  [path.join(ARCHIFY_RENDERERS, 'shared', 'validator.mjs'), path.join(SHIMS_DIR, 'validator-browser-stub.mjs')],
]);

const LIFECYCLE_PATH = path.join(ARCHIFY_RENDERERS, 'lifecycle', 'render-lifecycle.mjs');
const SEQUENCE_PATH = path.join(ARCHIFY_RENDERERS, 'sequence', 'render-sequence.mjs');
const DIAGNOSTICS_PATH = path.join(ARCHIFY_RENDERERS, 'shared', 'diagnostics.mjs');

function isInsideArchify(filePath) {
  return typeof filePath === 'string' && (filePath.startsWith(ARCHIFY_RENDERERS + path.sep) || filePath.startsWith(ARCHIFY_STORY + path.sep));
}

function scopeSvgSelector(selector) {
  return selector
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      if (part.startsWith(':root') || part.startsWith('html') || part.startsWith('body')) return null;
      if (part.startsWith('svg')) return `.archify-stage ${part}`;
      return `.archify-stage svg ${part}`;
    })
    .filter(Boolean)
    .join(', ');
}

function extractThemeBundle(svgBake) {
  const { BAKE_THEMES, BAKE_PRESETS, loadViewerStyles, resolveThemeVariables } = svgBake;
  const styles = loadViewerStyles();
  const themeVars = {};
  const cssParts = [];

  for (const theme of BAKE_THEMES) {
    themeVars[theme] = {};
    for (const preset of BAKE_PRESETS) {
      const vars = resolveThemeVariables(styles.rules, { theme, preset });
      const entries = Object.fromEntries(vars.entries());
      themeVars[theme][preset] = entries;
      const decls = Object.entries(entries)
        .map(([k, v]) => `  ${k}: ${v};`)
        .join('\n');
      cssParts.push(`.archify-stage[data-theme="${theme}"][data-preset="${preset}"] {\n${decls}\n}`);
    }
  }

  const SVG_SELECTOR_RE = /^(svg\b|\.c-|\.t-|\.a-|\.m-|\.sk-|\[data-legend|\[data-node|\[data-edge|\[data-lifecycle|\[data-sequence|\[data-change)/;
  const seen = new Set();
  for (const rule of styles.rules) {
    if (rule.media || rule.keyframes) continue;
    const rawSelector = String(rule.selector || '').trim();
    if (!rawSelector || rawSelector.includes(':hover') || rawSelector.includes(':focus')) continue;
    const parts = rawSelector.split(',').map((s) => s.trim()).filter(Boolean);
    const matching = parts.filter((part) => {
      if (part.startsWith('.diagram-container > svg')) return true;
      return SVG_SELECTOR_RE.test(part);
    });
    if (!matching.length) continue;
    const normalized = matching
      .map((part) => part.replace(/^\.diagram-container\s*>\s*svg/, 'svg'))
      .map((part) => part.replace(/^html\[data-theme="[^"]+"\]\s*/g, '').replace(/^html\[data-preset="[^"]+"\]\s*/g, ''));
    const scoped = normalized.map(scopeSvgSelector).filter(Boolean).join(', ');
    if (!scoped) continue;
    const body = rule.declarations
      .filter((d) => !/^(transition|animation|cursor|will-change)/.test(d.property))
      .map((d) => `  ${d.property}: ${d.value};`)
      .join('\n');
    if (!body) continue;
    const block = `${scoped} {\n${body}\n}`;
    if (!seen.has(block)) {
      seen.add(block);
      cssParts.push(block);
    }
  }

  const standaloneCss = [];
  for (const rule of styles.rules) {
    if (rule.media || rule.keyframes) continue;
    const rawSelector = String(rule.selector || '').trim();
    if (!rawSelector || rawSelector.includes(':hover') || rawSelector.includes(':focus')) continue;
    const matching = rawSelector
      .split(',')
      .map((s) => s.trim())
      .filter((part) => part.startsWith('.diagram-container > svg') || SVG_SELECTOR_RE.test(part))
      .map((part) => part.replace(/^\.diagram-container\s*>\s*svg/, 'svg'));
    if (!matching.length) continue;
    const body = rule.declarations
      .filter((d) => !/^(transition|animation|cursor|will-change)/.test(d.property))
      .map((d) => `${d.property}:${d.value}`)
      .join(';');
    if (!body) continue;
    standaloneCss.push(`${matching.join(',')}{${body}}`);
  }

  return {
    themes: BAKE_THEMES,
    presets: BAKE_PRESETS,
    stageCss: cssParts.join('\n'),
    standaloneSvgCss: standaloneCss.join('\n'),
    variables: themeVars,
  };
}

export function archifyBrowserRendererPlugin() {
  let cachedThemeModule = null;

  return {
    name: 'archify-browser-renderer',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (source === VIRTUAL_THEME_ID) return RESOLVED_VIRTUAL_THEME_ID;
      if (importer && isInsideArchify(importer.split('?')[0])) {
        const nodeShim = NODE_SHIMS.get(source);
        if (nodeShim) return nodeShim;
        if (source.startsWith('.') || path.isAbsolute(source)) {
          const cleanImporter = importer.split('?')[0];
          const resolved = path.resolve(path.dirname(cleanImporter), source);
          const sharedShim = SHARED_SHIMS.get(resolved);
          if (sharedShim) return sharedShim;
        }
      }
      return null;
    },
    async load(id) {
      if (id === RESOLVED_VIRTUAL_THEME_ID) {
        if (!cachedThemeModule) {
          const svgBakeUrl = pathToFileURL(path.join(ARCHIFY_RENDERERS, 'shared', 'svg-bake.mjs')).href;
          const svgBake = await import(svgBakeUrl);
          const bundle = extractThemeBundle(svgBake);
          cachedThemeModule = [
            `export const ARCHIFY_THEMES = ${JSON.stringify(bundle.themes)};`,
            `export const ARCHIFY_PRESETS = ${JSON.stringify(bundle.presets)};`,
            `export const ARCHIFY_STAGE_CSS = ${JSON.stringify(bundle.stageCss)};`,
            `export const ARCHIFY_STANDALONE_SVG_CSS = ${JSON.stringify(bundle.standaloneSvgCss)};`,
            `export const ARCHIFY_THEME_VARIABLES = ${JSON.stringify(bundle.variables)};`,
          ].join('\n');
        }
        return cachedThemeModule;
      }
      return null;
    },
    transform(code, id) {
      const cleanId = id.split('?')[0];
      if (cleanId === DIAGNOSTICS_PATH) {
        return {
          code: code
            .replace(
              'const DIAGNOSTIC_MODE = process.env.ARCHIFY_DIAGNOSTIC_FORMAT === \'json\';',
              'const DIAGNOSTIC_MODE = false;',
            )
            .replace(
              'const readerSignal = new Int32Array(new SharedArrayBuffer(4));',
              'const readerSignal = null;',
            ),
          map: null,
        };
      }
      if (cleanId === LIFECYCLE_PATH) {
        const stripped = code.replace(
          /if\s*\(sameEntry\(process\.argv\[1\][\s\S]*?\n\}\s*$/,
          '',
        );
        return {
          code: `${stripped}\nexport { compileLifecycle };\n`,
          map: null,
        };
      }
      if (cleanId === SEQUENCE_PATH) {
        const stripped = code
          .replace(/if\s*\(sameEntry\(process\.argv\[1\][\s\S]*?\n\}\s*$/, '')
          .replace("fs.readFileSync(new URL('../../assets/template.html', import.meta.url), 'utf8')", "''");
        return {
          code: stripped,
          map: null,
        };
      }
      return null;
    },
  };
}
