import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

// Series colors are the values a chart inherits. Editorial charts sit on the
// page paper because that panel is transparent. The other styles sit on the panel.

const css = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '../archify/explainer/reader.css'),
  'utf8',
);

const PALETTE = {
  'clean light': ['#2457d6', '#b26a00', '#13834b', '#6a4fc8', '#c4321f', '#0f6f86', '#a33b78', '#6b6a22'],
  'clean dark': ['#7aa2ff', '#e9b04f', '#5cc98d', '#a994f5', '#f2806f', '#6ec9d4', '#e7a3c4', '#d4cf86'],
  'editorial light': ['#6f6a62', '#9c2f1f', '#2f6a4c', '#3d5878', '#7a3d55', '#8a6232', '#3a3f8a', '#4a7a28'],
  'editorial dark': ['#7a7670', '#e0806b', '#9dceb4', '#d9c48a', '#e7b0c4', '#a9c6d9', '#e4c4f0', '#d4e4a8'],
  'product light': ['#5b4bf5', '#b26a00', '#0e8a5b', '#d23b52', '#1f6cb8', '#0f7484', '#c4377a', '#6a7420'],
  'product dark': ['#8d80ff', '#e9b04f', '#6fd4b0', '#ff8b9c', '#8eb8ff', '#e7a8d0', '#dfe08a', '#e8c4a0'],
  'swiss light': ['#8c8c8c', '#ff4f00', '#1e4e8c', '#1e7a46', '#a33b45', '#0f6e7c', '#5a3d8c', '#8a5e2e'],
  'swiss dark': ['#787878', '#ff6a1f', '#a9c6f0', '#7ed4a8', '#f0a8b0', '#7ec8d4', '#d0b8f0', '#ead4a0'],
};

const MUTED = {
  'clean light': ['#6a707c', '#9aa0aa'],
  'clean dark': ['#8d94a1', '#5f6672'],
  'editorial light': ['#7a7166', '#a39a8e'],
  'editorial dark': ['#a1978a', '#6f675d'],
  'product light': ['#626a7b', '#99a0ae'],
  'product dark': ['#8e93a8', '#5d6278'],
  'swiss light': ['#6b6b6b', '#a0a0a0'],
  'swiss dark': ['#9a9a9a', '#5c5c5c'],
};

function matchingClose(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source.startsWith('/*', i)) {
      i = source.indexOf('*/', i + 2) + 1;
      continue;
    }
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  assert.fail('unclosed block in reader.css');
}

function parseRules(source) {
  const rules = [];
  const media = [];
  let i = 0;
  while (i < source.length) {
    if (source.startsWith('/*', i)) {
      i = source.indexOf('*/', i + 2) + 2;
      continue;
    }
    if (/\s/.test(source[i])) {
      i += 1;
      continue;
    }
    if (source[i] === '}') {
      assert.ok(media.length > 0, `unbalanced brace in reader.css at ${i}`);
      media.pop();
      i += 1;
      continue;
    }
    if (source[i] === '@') {
      const open = source.indexOf('{', i);
      const head = source.slice(i, open).trim();
      media.push(head.startsWith('@media') ? head.slice('@media'.length).trim() : null);
      i = open + 1;
      continue;
    }
    const open = source.indexOf('{', i);
    assert.ok(open > i, 'selector without a block');
    const close = matchingClose(source, open);
    rules.push({
      selector: source.slice(i, open).trim(),
      decls: declarations(source.slice(open + 1, close)),
      media: media.slice(),
      order: rules.length,
    });
    i = close + 1;
  }
  return rules;
}

function declarations(body) {
  const map = new Map();
  for (const part of body.split(';')) {
    const cut = part.indexOf(':');
    if (cut < 0) continue;
    const name = part.slice(0, cut).trim();
    if (name.startsWith('--')) map.set(name, part.slice(cut + 1).trim());
  }
  return map;
}

function mediaMatches(queries, scenario) {
  if (queries.some((query) => query == null)) return false;
  return queries.every((query) => query.split(/\s+and\s+/).every((part) => {
    if (part === 'screen') return scenario.medium === 'screen';
    if (part === 'print') return scenario.medium === 'print';
    if (part === '(prefers-color-scheme:dark)') return scenario.scheme === 'dark';
    return false;
  }));
}

function specificity(selector) {
  const attributes = selector.match(/\[[^\]]+\]/g) ?? [];
  const classes = selector.match(/\.[\w-]+/g) ?? [];
  const pseudos = selector.match(/:root|:not\(/g) ?? [];
  return attributes.length + classes.length + pseudos.filter((item) => item === ':root').length;
}

function splitSelectors(selector) {
  return selector.split(',').map((part) => part.trim()).filter(Boolean);
}

function matchesCompound(compound, element, scenario) {
  const classNames = compound.match(/\.[\w-]+/g) ?? [];
  if (element === 'chart') return classNames.length === 1 && classNames[0] === '.chart';
  if (classNames.length > 0) return false;
  const style = compound.match(/\[data-style=([^\]]+)\]/);
  if (style && scenario.style !== style[1]) return false;
  if (compound.includes(':not([data-theme])')) {
    if (scenario.theme != null) return false;
  } else {
    const theme = compound.match(/\[data-theme=([^\]]+)\]/);
    if (theme && scenario.theme !== theme[1]) return false;
  }
  return /:root|\[[^\]]+\]/.test(compound);
}

function matches(selector, element, scenario) {
  const parts = selector.trim().split(/\s+/);
  if (element === 'chart' && parts.length === 2) {
    return matchesCompound(parts[0], 'html', scenario) && matchesCompound(parts[1], 'chart', scenario);
  }
  if (parts.length !== 1) return false;
  return matchesCompound(parts[0], element, scenario);
}

function used(rules, scenario, element, name) {
  let best = null;
  for (const rule of rules) {
    if (!mediaMatches(rule.media, scenario) || !rule.decls.has(name)) continue;
    for (const selector of splitSelectors(rule.selector)) {
      if (!matches(selector, element, scenario)) continue;
      const spec = specificity(selector);
      if (!best || spec > best.spec || (spec === best.spec && rule.order > best.order)) {
        best = { spec, order: rule.order, value: rule.decls.get(name) };
      }
    }
  }
  return best?.value ?? null;
}

function seriesColor(rules, scenario, index) {
  const name = `--pele-series-${index}`;
  return used(rules, scenario, 'chart', name) ?? used(rules, scenario, 'html', name);
}

function hexChannels(value) {
  let hex = value.slice(1);
  if (hex.length === 3) hex = hex.split('').map((channel) => channel + channel).join('');
  return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
}

function contrast(foreground, background) {
  const luminance = (channels) => channels.map((channel) => (
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  )).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const lighter = Math.max(luminance(hexChannels(foreground)), luminance(hexChannels(background)));
  const darker = Math.min(luminance(hexChannels(foreground)), luminance(hexChannels(background)));
  return (lighter + 0.05) / (darker + 0.05);
}

function surface(rules, scenario) {
  const token = scenario.style === 'editorial' ? '--paper' : '--panel';
  return used(rules, scenario, 'html', token);
}

const rules = parseRules(css);
const styles = ['clean', 'editorial', 'product', 'swiss'];

for (const style of styles) {
  for (const themeName of ['light', 'dark']) {
    const scenario = {
      style,
      theme: themeName,
      scheme: 'light',
      medium: 'screen',
    };
    test(`${style} ${themeName} chart series are the explicit palette at 3:1`, () => {
      const colors = [1, 2, 3, 4, 5, 6, 7, 8].map((index) => seriesColor(rules, scenario, index));
      assert.deepEqual(colors, PALETTE[`${style} ${themeName}`]);
      assert.equal(new Set(colors).size, 8);
      const ground = surface(rules, scenario);
      for (const color of colors) {
        const ratio = contrast(color, ground);
        assert.ok(ratio >= 3, `${color} on ${ground} is ${ratio.toFixed(2)}:1`);
      }
      assert.deepEqual(
        [used(rules, scenario, 'html', '--muted'), used(rules, scenario, 'html', '--faint')],
        MUTED[`${style} ${themeName}`],
      );
    });
  }

  test(`${style} follows the dark palette when the system is dark and no theme is chosen`, () => {
    const scenario = { style, theme: undefined, scheme: 'dark', medium: 'screen' };
    const colors = [1, 2, 3, 4, 5, 6, 7, 8].map((index) => seriesColor(rules, scenario, index));
    assert.deepEqual(colors, PALETTE[`${style} dark`]);
    assert.equal(new Set(colors).size, 8);
    const ground = surface(rules, scenario);
    for (const color of colors) {
      const ratio = contrast(color, ground);
      assert.ok(ratio >= 3, `${color} on ${ground} is ${ratio.toFixed(2)}:1`);
    }
    assert.deepEqual(
      [used(rules, scenario, 'html', '--muted'), used(rules, scenario, 'html', '--faint')],
      MUTED[`${style} dark`],
    );
  });
}

test('a dark clean page prints the light series on the light print surface', () => {
  const scenario = { style: 'clean', theme: 'dark', scheme: 'dark', medium: 'print' };
  const colors = [1, 2, 3, 4, 5, 6, 7, 8].map((index) => seriesColor(rules, scenario, index));
  assert.deepEqual(colors, PALETTE['clean light']);
  assert.equal(new Set(colors).size, 8);
  const ground = surface(rules, scenario);
  for (const color of colors) {
    const ratio = contrast(color, ground);
    assert.ok(ratio >= 3, `${color} on ${ground} is ${ratio.toFixed(2)}:1`);
  }
});

test('a dark editorial page prints its light series on the page paper', () => {
  const scenario = { style: 'editorial', theme: 'dark', scheme: 'dark', medium: 'print' };
  const colors = [1, 2, 3, 4, 5, 6, 7, 8].map((index) => seriesColor(rules, scenario, index));
  assert.deepEqual(colors, PALETTE['editorial light']);
  assert.equal(new Set(colors).size, 8);
  const ground = surface(rules, scenario);
  for (const color of colors) {
    const ratio = contrast(color, ground);
    assert.ok(ratio >= 3, `${color} on ${ground} is ${ratio.toFixed(2)}:1`);
  }
});

test('an explicit light editorial page keeps its own series in print', () => {
  const scenario = { style: 'editorial', theme: 'light', scheme: 'light', medium: 'print' };
  const colors = [1, 2, 3, 4, 5, 6, 7, 8].map((index) => seriesColor(rules, scenario, index));
  assert.deepEqual(colors, PALETTE['editorial light']);
  for (const color of colors) assert.ok(contrast(color, surface(rules, scenario)) >= 3);
});

for (const style of ['product', 'swiss']) {
  test(`a dark ${style} page prints its light series`, () => {
    const scenario = { style, theme: 'dark', scheme: 'dark', medium: 'print' };
    const colors = [1, 2, 3, 4, 5, 6, 7, 8].map((index) => seriesColor(rules, scenario, index));
    assert.deepEqual(colors, PALETTE[`${style} light`]);
    assert.equal(new Set(colors).size, 8);
    const ground = surface(rules, scenario);
    for (const color of colors) {
      const ratio = contrast(color, ground);
      assert.ok(ratio >= 3, `${color} on ${ground} is ${ratio.toFixed(2)}:1`);
    }
  });
}
