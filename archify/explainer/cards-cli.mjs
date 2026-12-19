import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  COMMAND_USAGE, artifactIdentity, cliConsole, cliCwd, cliEnv, diagnostic, prepareExplainerInput, setCliExitCode,
} from '../bin/cli/runtime.mjs';
import { BAKE_PRESETS, BAKE_THEMES } from '../renderers/shared/svg-bake.mjs';
import { resolveNativeOutputDirectory, resolveOutputPath } from '../renderers/shared/output-path.mjs';
import { containedBy } from '../renderers/shared/path-semantics.mjs';
import { createOwnedTempDirectory } from '../renderers/shared/owned-temp-directory.mjs';
import { publishStorySvgOutputs } from '../story/output.mjs';
import { checkExplainerHtml, findExplainerMarkup } from './check.mjs';
import { buildSocialCards } from './social-cards.mjs';

const usage = () => 'archify explainer ' + COMMAND_USAGE.explainer;

function parseOptions(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      theme: { type: 'string', default: 'light' }, preset: { type: 'string', default: 'classic' },
      'png-dir': { type: 'string' }, 'repo-root': { type: 'string' }, json: { type: 'boolean' },
    },
  });
  if (positionals.length !== 3 || positionals[0] !== 'cards') throw Error(usage());
  if (!BAKE_THEMES.includes(values.theme)) throw Error('--theme expects light or dark.');
  if (!BAKE_PRESETS.includes(values.preset)) throw Error('--preset expects ' + BAKE_PRESETS.join(', ') + '.');
  return {
    input: path.resolve(cliCwd(), positionals[1]), output: positionals[2],
    theme: values.theme, preset: values.preset,
    pngDir: values['png-dir'] === undefined ? null : resolveNativeOutputDirectory(values['png-dir'], { cwd: cliCwd() }),
    repoRoot: values['repo-root'] && path.resolve(cliCwd(), values['repo-root']),
  };
}

async function readInput({ input, repoRoot }) {
  const bytes = fs.readFileSync(input);
  const inputPaths = [input];
  if (/\.html?$/i.test(input) || /^\s*<(?:!doctype|html)\b/i.test(bytes.toString('utf8', 0, 256))) {
    const html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const markup = findExplainerMarkup(html);
    const result = checkExplainerHtml(html, { file: input, markup, checkNative: false });
    if (!result.ok) throw Object.assign(Error('Invalid Explainer page.'), { archifyDiagnostics: result.diagnostics });
    // The checker verified the unpacked digest. Cards only read the visible
    // document, excerpts and SVGs, so leave compressed child viewers alone.
    const payload = markup.scripts.find(script => script.attrs.id === 'archify-explainer-prepared');
    return { bundle: JSON.parse(payload.text), inputPaths };
  }
  const bundle = await prepareExplainerInput(bytes, input, { repoRoot });
  for (const resource of bundle.dependencies) {
    if (resource.path && !resource.inline && resource.kind !== 'repository') inputPaths.push(resource.path);
  }
  return { bundle, inputPaths };
}

async function exportPngs(deck, temp) {
  const { ChromeVisualBrowser, findChrome } = await import('../bin/visual-check.mjs');
  const chrome = findChrome({ env: cliEnv() });
  if (!chrome) throw Error('Set ARCHIFY_CHROME to a Chrome or Chromium executable, or omit --png-dir.');
  const file = path.join(temp, 'cards.html');
  fs.writeFileSync(file, deck.html, { flag: 'wx' });
  const browser = new ChromeVisualBrowser(chrome);
  try {
    const session = await browser.sessionPromise;
    const send = (method, params) => browser.cdp.send(method, params, session, 30000);
    await send('Network.enable', {});
    await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    await send('Page.navigate', { url: pathToFileURL(file).href });
    await loaded;
    for (let i = 0; i < deck.cardCount; i++) {
      const response = await send('Runtime.evaluate', {
        expression: `(async () => {
          await ArchifySocialCards.ready;
          const blob = await ArchifySocialCards.exportPNG(${i});
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(reader.error);
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.readAsDataURL(blob);
          });
        })()`,
        awaitPromise: true, returnByValue: true,
      });
      if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      const bytes = Buffer.from(response.result.value, 'base64');
      if (bytes.readUInt32BE(16) !== deck.width || bytes.readUInt32BE(20) !== deck.height) throw Error('Unexpected PNG dimensions.');
      fs.writeFileSync(path.join(temp, i + '.png'), bytes, { flag: 'wx' });
    }
  } finally {
    await browser.close();
  }
}

async function publish(deck, options, inputPaths) {
  const { output } = options;
  const htmlPath = resolveOutputPath({ requestedOutput: output, cwd: cliCwd(), inputPaths }).outputPath;
  const pngs = options.pngDir ? Array.from({ length: deck.cardCount }, (_, i) =>
    path.join(options.pngDir, 'card-' + String(i + 1).padStart(2, '0') + '.png')) : [];
  if (options.pngDir && (containedBy(htmlPath, options.pngDir).status === 'match'
    || pngs.some(file => containedBy(file, path.dirname(htmlPath)).status === 'match'))) {
    throw Error('An output file cannot also be a directory for another card output.');
  }
  const files = [htmlPath, ...pngs];
  const guard = file => resolveOutputPath({
    requestedOutput: file, inputPaths, otherOutputPaths: files.filter(other => other !== file),
    requiredExtension: file === htmlPath ? '.html' : '.png',
  });
  files.forEach(guard);
  const temp = pngs.length ? createOwnedTempDirectory('archify-social-cards-') : null;
  try {
    if (temp) await exportPngs(deck, temp.path);
    // Publish only after every PNG has encoded. Reuse the transactional
    // multi-artifact writer so a failed destination restores the prior set.
    publishStorySvgOutputs(files, guard, write => {
      write(htmlPath, deck.html);
      pngs.forEach((file, i) => write(file, fs.readFileSync(path.join(temp.path, i + '.png'))));
    }, { outputLabel: 'Explainer card', svgLabel: 'Explainer card', codePrefix: 'explainer' });
    return { output: htmlPath, pngs };
  } finally {
    await temp?.cleanup();
  }
}

export async function commandExplainerCards(args) {
  if (args.length === 2 && args[0] === 'cards' && args[1] === '--help') return cliConsole().log(usage());
  const command = { command: 'explainer', action: 'cards' };
  let stage = 'arguments', options;
  try {
    options = parseOptions(args);
    stage = 'input';
    const { bundle, inputPaths } = await readInput(options);
    stage = 'render';
    const deck = buildSocialCards(bundle, options);
    stage = 'export';
    const files = await publish(deck, options, inputPaths);
    const { html, ...description } = deck;
    const result = { ok: true, ...command, ...description, ...files, ...artifactIdentity(Buffer.from(html)) };
    cliConsole().log(args.includes('--json') ? JSON.stringify(result, null, 2) : files.output);
  } catch (error) {
    const diagnostics = error.archifyDiagnostics || error.diagnostics || [diagnostic({
      code: stage === 'arguments' ? 'cli/invalid-arguments' : 'explainer/cards-' + stage,
      message: error.message, subject: { input: options?.input, output: options?.output },
      evidence: { reason: error.code || error.message }, supportedFixes: [usage()],
    })];
    if (args.includes('--json')) cliConsole().log(JSON.stringify({ ok: false, ...command, stage, diagnostics }, null, 2));
    else cliConsole().error(diagnostics.map(item => item.message).join('\n'));
    setCliExitCode(stage === 'arguments' ? 2 : 1);
  }
}
