import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEBSITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(WEBSITE_DIR, '..');
const ARCHIFY_RENDERERS = path.join(REPO_ROOT, 'archify', 'renderers');
const ARCHIFY_SHARED = path.join(REPO_ROOT, 'archify', 'shared');
const ARCHIFY_STORY = path.join(REPO_ROOT, 'archify', 'story');
const ARCHIFY_SCRIPTS = path.join(REPO_ROOT, 'archify', 'scripts');
const SHIMS_DIR = path.join(WEBSITE_DIR, 'src', 'lib', 'archify-shims');

const VIRTUAL_THEME_ID = 'virtual:archify-svg-theme';
const RESOLVED_VIRTUAL_THEME_ID = `\0${VIRTUAL_THEME_ID}`;

const toPosix = (p) => String(p ?? '').replace(/\\/g, '/');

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
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'renderer-context.mjs')), path.join(SHIMS_DIR, 'renderer-context-browser.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'brand-marks.mjs')), path.join(SHIMS_DIR, 'brand-marks-browser.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'cli.mjs')), path.join(SHIMS_DIR, 'cli-stub.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'path-semantics.mjs')), path.join(SHIMS_DIR, 'path-semantics-stub.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'svg-bake.mjs')), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'svg-export.mjs')), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'output-path.mjs')), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'owned-temp-directory.mjs')), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'svg-output.mjs')), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [toPosix(path.join(ARCHIFY_SHARED, 'vendor', 'html-parser.mjs')), path.join(SHIMS_DIR, 'excalidraw-deps-stub.mjs')],
  [toPosix(path.join(ARCHIFY_SCRIPTS, 'check-render-output.mjs')), path.join(SHIMS_DIR, 'check-render-output-stub.mjs')],
  [toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'validator.mjs')), path.join(SHIMS_DIR, 'validator-browser-stub.mjs')],
]);

const LIFECYCLE_PATH = toPosix(path.join(ARCHIFY_RENDERERS, 'lifecycle', 'render-lifecycle.mjs'));
const SEQUENCE_PATH = toPosix(path.join(ARCHIFY_RENDERERS, 'sequence', 'render-sequence.mjs'));
const ERD_PATH = toPosix(path.join(ARCHIFY_RENDERERS, 'erd', 'render-erd.mjs'));
const CLASS_PATH = toPosix(path.join(ARCHIFY_RENDERERS, 'class', 'render-class.mjs'));
const TIMELINE_PATH = toPosix(path.join(ARCHIFY_RENDERERS, 'timeline', 'render-timeline.mjs'));
const DIAGNOSTICS_PATH = toPosix(path.join(ARCHIFY_RENDERERS, 'shared', 'diagnostics.mjs'));
const ARCHIFY_RENDERERS_POSIX = `${toPosix(ARCHIFY_RENDERERS)}/`;
const ARCHIFY_SHARED_POSIX = `${toPosix(ARCHIFY_SHARED)}/`;
const ARCHIFY_STORY_POSIX = `${toPosix(ARCHIFY_STORY)}/`;

function isInsideArchify(filePath) {
  if (typeof filePath !== 'string') return false;
  const norm = toPosix(filePath);
  return norm.startsWith(ARCHIFY_RENDERERS_POSIX) || norm.startsWith(ARCHIFY_STORY_POSIX) || norm.startsWith(ARCHIFY_SHARED_POSIX);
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
  const { BAKE_THEMES, BAKE_PRESETS, loadViewerStyles, resolveThemeVariables, collectSvgRules } = svgBake;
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

  // Reuse native svg-bake selector rescoping so html[data-theme]/[data-preset]
  // paint rules survive as svg[data-theme]/[data-preset] in preview and export.
  const collected = collectSvgRules(styles.rules, {
    theme: BAKE_THEMES[0],
    preset: BAKE_PRESETS[0],
    variables: new Map(),
    switchable: true,
  });
  const stageSeen = new Set();
  const standaloneCss = [];
  for (const ruleText of collected) {
    const braceIdx = ruleText.indexOf('{');
    if (braceIdx === -1) continue;
    const selector = ruleText.slice(0, braceIdx).trim();
    const body = ruleText.slice(braceIdx + 1, ruleText.lastIndexOf('}')).trim();
    if (!body) continue;
    const filteredDecls = body
      .split(';')
      .map((s) => s.trim())
      .filter((decl) => decl && !/^(transition|animation|cursor|will-change)\s*:/.test(decl));
    if (!filteredDecls.length) continue;
    const scoped = scopeSvgSelector(selector);
    if (scoped) {
      const block = `${scoped} {\n  ${filteredDecls.join(';\n  ')};\n}`;
      if (!stageSeen.has(block)) {
        stageSeen.add(block);
        cssParts.push(block);
      }
    }
    standaloneCss.push(`${selector}{${filteredDecls.join(';')}}`);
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
          const resolved = toPosix(path.resolve(path.dirname(cleanImporter), source));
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
      const cleanId = toPosix(id.split('?')[0]);
      if (cleanId === DIAGNOSTICS_PATH) {
        return {
          code: code
            .replace(
              'const DIAGNOSTIC_MODE = process.env.ARCHIFY_DIAGNOSTIC_FORMAT === \'json\';',
              'const DIAGNOSTIC_MODE = false;',
            )
            .replace(
              'getContext: () => rendererContext() ?? process,',
              'getContext: () => rendererContext() ?? (typeof process !== \'undefined\' ? process : { env: {}, argv: [], cwd: () => \'/\' }),',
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
      if (cleanId === ERD_PATH || cleanId === TIMELINE_PATH) {
        const stripped = code.replace(
          /if\s*\(sameEntry\(process\.argv\[1\][\s\S]*?\n\}\s*$/,
          '',
        );
        return {
          code: stripped,
          map: null,
        };
      }
      if (cleanId === CLASS_PATH) {
        const stripped = code.replace(
          /if\s*\(sameEntry\(process\.argv\[1\][\s\S]*?\n\}\s*$/,
          '',
        );
        return {
          code: `${stripped}\nexport { compileClass };\n`,
          map: null,
        };
      }
      return null;
    },
  };
}
