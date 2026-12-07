import fs from 'node:fs';
import { transformSync } from 'esbuild';

const source = fs.readFileSync(new URL('../archify/explainer/follow-ups.source.js', import.meta.url), 'utf8')
  .replace(/\r\n?/g, '\n');
const output = new URL('../archify/explainer/follow-ups.js', import.meta.url);
const { code } = transformSync(source, {
  target: 'es2022',
  charset: 'utf8',
  minifyIdentifiers: true,
  minifySyntax: true,
  minifyWhitespace: true,
  legalComments: 'none',
});
const generated = '/* Generated from follow-ups.source.js. Run pnpm run generate:explainer-reader. */\n' + code;
if (process.argv.includes('--check')) {
  if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== generated) {
    throw new Error('Explainer follow-ups reader is stale. Run pnpm run generate:explainer-reader.');
  }
} else {
  fs.writeFileSync(output, generated);
}
