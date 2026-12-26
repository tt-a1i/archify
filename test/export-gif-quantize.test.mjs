import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const viewerSource = fs.readFileSync(path.resolve(__dirname, '..', 'viewer', 'export.js'), 'utf8');

// The GIF quantizer only exists inside the Viewer closure, which needs a page.
// Lift its pure functions out of the source so their behaviour can be checked
// directly, with the same constants the shipped bundle carries.
function functionSource(name) {
  const start = viewerSource.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists in viewer/export.js`);
  let depth = 0;
  for (let i = viewerSource.indexOf('{', start); i < viewerSource.length; i++) {
    if (viewerSource[i] === '{') depth++;
    else if (viewerSource[i] === '}' && --depth === 0) return viewerSource.slice(start, i + 1);
  }
  throw new Error(`${name} is not balanced`);
}

function loadQuantizer() {
  const constants = ['GIF_RARITY_EXPONENT', 'GIF_BUCKET_MIN', 'GIF_DITHER_FLOOR']
    .map((name) => viewerSource.match(new RegExp(`var ${name} = ([^;]+);`))[0]);
  const names = ['gifColorKey', 'gifBucketKey', 'gifBucketHistogram', 'gifPaletteFromHistogram', 'medianCutGifPalette',
    'createGifColorCache', 'gifQuantize', 'gifWriteSubBlocks', 'gifLzwEncode', 'writeGifHeader', 'writeGifFrame'];
  const functions = names.map(functionSource);
  return new Function([...constants, ...functions, `return { ${names.join(', ')}, GIF_DITHER_FLOOR };`].join('\n'))();
}

const BACKGROUND = [237, 246, 250];
const GRID = [234, 244, 249];
const INK = [20, 42, 59];
const rgb = (key) => [key & 0xff, (key >>> 8) & 0xff, (key >>> 16) & 0xff];

function pseudoRandom(seed) {
  return () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 256;
}

function bruteForceNearest(palette, r, g, b, firstIndex = 0) {
  let index = firstIndex;
  let best = Infinity;
  for (let i = firstIndex; i < palette.length; i++) {
    const dr = r - (palette[i] & 0xff);
    const dg = g - ((palette[i] >>> 8) & 0xff);
    const db = b - ((palette[i] >>> 16) & 0xff);
    const distance = dr * dr * 2 + dg * dg * 4 + db * db * 3;
    if (distance < best) { best = distance; index = i; }
  }
  return index;
}

test('GIF nearest-colour lookup is exact where palette entries meet', () => {
  const { gifColorKey, createGifColorCache, GIF_DITHER_FLOOR } = loadQuantizer();
  const palette = [BACKGROUND, [231, 243, 248], [244, 249, 252], [243, 246, 250], [255, 255, 255],
    [230, 240, 246], INK, [150, 160, 170]].map((color) => gifColorKey(...color));
  const cache = createGifColorCache(palette, 0);
  // Every colour around the light entries, where the boundaries are dense.
  for (let r = 222; r <= 255; r++) {
    for (let g = 234; g <= 255; g++) {
      for (let b = 238; b <= 255; b++) {
        assert.equal(cache.lookup(r, g, b), bruteForceNearest(palette, r, g, b), `lookup ${r},${g},${b}`);
      }
    }
  }
  // A spread over the whole cube.
  const next = pseudoRandom(12345);
  for (let i = 0; i < 20000; i++) {
    const [r, g, b] = [next(), next(), next()];
    assert.equal(cache.lookup(r, g, b), bruteForceNearest(palette, r, g, b), `lookup ${r},${g},${b}`);
  }
  // A value next to the lane background must not be pushed onto a far entry:
  // that lookup error is what turned background dithering into speckle.
  assert.equal(cache.lookup(238, 247, 247), palette.indexOf(gifColorKey(...BACKGROUND)));
  assert.equal(GIF_DITHER_FLOOR, 2);
});

test('GIF quantizer keeps a flat background flat around fine grid lines and ink', () => {
  const { gifColorKey, createGifColorCache, gifQuantize } = loadQuantizer();
  const width = 96;
  const height = 72;
  const frame = new Uint8ClampedArray(width * height * 4);
  const raw = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return null;
    return [...frame.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = (x % 12 === 5 || y === 36) ? GRID : BACKGROUND;
      // One soft anti-aliased disc in the middle: the only strong edge, kept
      // away from the frame border so no error travels along an edge.
      const coverage = Math.max(0, Math.min(1, 1.5 - (Math.hypot(x - 48, y - 36) - 6) / 3));
      const blend = color.map((channel, i) => Math.round(channel + (INK[i] - channel) * coverage));
      frame.set([...blend, 255], (y * width + x) * 4);
    }
  }
  // Lighter entries exist in the palette although nothing in the frame is
  // lighter than its background; runaway dithering would pull them in.
  const palette = [[255, 255, 255], [244, 249, 252], [243, 246, 250], BACKGROUND, [231, 243, 248],
    [230, 240, 246], [120, 130, 140], [70, 90, 105], INK].map((color) => gifColorKey(...color));
  const indexes = gifQuantize({ width, height, data: frame }, palette, createGifColorCache(palette, 0), 0);

  const sameAs = (color, reference) => color.every((channel, i) => channel === reference[i]);
  const isBackground = (color) => sameAs(color, BACKGROUND);
  const isGrid = (color) => sameAs(color, GRID);
  const isOneOf = (output, candidate) => sameAs(output, candidate);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const output = rgb(palette[indexes[y * width + x]]);
      // Nothing in the frame is lighter than its background.
      assert.ok(output[0] <= BACKGROUND[0], `lighter speckle at ${x},${y}: ${output}`);
      const color = raw(x, y);
      // Every background pixel absorbs the error the soft edge and the grid
      // lines shed, however near the edge it is.
      if (isBackground(color)) assert.deepEqual(output, BACKGROUND, `flat pixel changed at ${x},${y}`);
    }
  }
  // Away from the edge, a grid line lands on the background or on its
  // nearest darker entry and never bleeds further.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // A grid line conducts the edge's leftover error for a few pixels;
      // beyond that reach it settles on the background or its darker entry.
      if (!isGrid(raw(x, y)) || Math.hypot(x - 48, y - 36) <= 20) continue;
      const output = rgb(palette[indexes[y * width + x]]);
      assert.ok(isOneOf(output, BACKGROUND) || isOneOf(output, [231, 243, 248]), `grid pixel changed at ${x},${y}: ${output}`);
    }
  }
});

test('GIF palette keeps the colour most pixels have, not the first one sampled', () => {
  const { gifColorKey, gifBucketHistogram, gifPaletteFromHistogram, medianCutGifPalette } = loadQuantizer();
  const histogram = new Map([[gifColorKey(236, 244, 249), 5], [gifColorKey(237, 246, 250), 500]]);
  const bucket = [...gifBucketHistogram(histogram).values()][0];
  assert.deepEqual([bucket.r, bucket.g, bucket.b], BACKGROUND);
  assert.equal(bucket.count, 505);
  // A box takes the colour of most of its pixels, even when the weight used
  // to split boxes says otherwise.
  const [color] = medianCutGifPalette([
    { r: 237, g: 246, b: 250, count: 1000, weight: 10 },
    { r: 234, g: 244, b: 249, count: 1, weight: 100 },
  ], 1, (item) => item.weight);
  assert.deepEqual(rgb(color), BACKGROUND);
  // The background of a busy frame still gets its own palette entry. The
  // frame holds well over 256 colours, so the palette really is reduced.
  const busy = new Map([[gifColorKey(...BACKGROUND), 900000]]);
  for (let i = 0; i < 600; i++) {
    const key = gifColorKey((i * 37) % 256, (i * 61 + 7) % 256, (i * 97 + 13) % 256);
    busy.set(key, (busy.get(key) || 0) + 3);
  }
  assert.ok(busy.size > 256);
  const reduced = gifPaletteFromHistogram(busy, 256, false);
  assert.equal(reduced.length, 256);
  assert.ok(reduced.includes(gifColorKey(...BACKGROUND)));
  // With transparency reserved the palette is one entry shorter and starts
  // with the transparent slot, which stores black.
  const withTransparency = gifPaletteFromHistogram(busy, 256, true);
  assert.equal(withTransparency.length, 256);
  assert.equal(withTransparency[0], 0);
  assert.ok(withTransparency.includes(gifColorKey(...BACKGROUND)));
});

test('GIF opaque black keeps its own colour and never takes the transparent slot', () => {
  const { gifColorKey, createGifColorCache, gifPaletteFromHistogram, gifQuantize } = loadQuantizer();
  // Index 0 is reserved for transparency and stores black. The most frequent
  // colour comes next, so a search that starts at index 0 would hand every
  // opaque black pixel to the transparent slot and then to the background.
  const histogram = new Map([
    [gifColorKey(...BACKGROUND), 5000], [gifColorKey(0, 0, 0), 300], [gifColorKey(...INK), 200], [gifColorKey(200, 30, 40), 50],
  ]);
  const palette = gifPaletteFromHistogram(histogram, 256, true);
  assert.equal(palette.length, 5);
  assert.equal(palette[0], 0);
  const black = palette.indexOf(gifColorKey(0, 0, 0));
  assert.ok(black >= 1);
  const cache = createGifColorCache(palette, 1);
  assert.equal(cache.lookup(0, 0, 0), black);
  assert.equal(cache.lookup(1, 1, 1), black);
  assert.equal(cache.lookup(...BACKGROUND), palette.indexOf(gifColorKey(...BACKGROUND)));
  for (let i = 0; i < 4000; i++) {
    const r = (i * 7) % 256, g = (i * 13 + 1) % 256, b = (i * 29 + 5) % 256;
    assert.equal(cache.lookup(r, g, b), bruteForceNearest(palette, r, g, b, 1), `lookup ${r},${g},${b}`);
  }
  // Arrowhead, text and background pixels of a frame next to a transparent one.
  const width = 4;
  const height = 1;
  const frame = new Uint8ClampedArray([0, 0, 0, 255, ...INK, 255, 0, 0, 0, 0, ...BACKGROUND, 255]);
  const indexes = gifQuantize({ width, height, data: frame }, palette, cache, 1);
  assert.deepEqual([...indexes], [black, palette.indexOf(gifColorKey(...INK)), 0, palette.indexOf(gifColorKey(...BACKGROUND))]);
});

test('GIF error diffusion reaches the neighbouring pixels it is meant for', () => {
  const { gifColorKey, createGifColorCache, gifQuantize } = loadQuantizer();
  // A colour exactly between two entries ties to the lower index and sheds
  // its error; only when that error lands on the right neighbour does it pile
  // up enough to tip the next pixel of a line over to the other entry.
  const palette = [BACKGROUND, [229, 246, 250]].map((color) => gifColorKey(...color));
  const between = [233, 246, 250];
  const quantize = (paint) => {
    const width = 8;
    const height = 5;
    const frame = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) frame.set([...(paint(x, y) ? between : BACKGROUND), 255], (y * width + x) * 4);
    }
    return { width, height, indexes: gifQuantize({ width, height, data: frame }, palette, createGifColorCache(palette, 0), 0) };
  };
  const row = quantize((x, y) => y === 2 && x >= 1 && x <= 5);
  assert.ok([1, 2, 3, 4, 5].some((x) => row.indexes[2 * 8 + x] === 1), 'error accumulates along a row');
  assert.ok([...row.indexes].filter((index) => index === 1).length < 5, 'the line starts on the tied entry');
  const column = quantize((x, y) => x === 4 && y >= 1 && y <= 3);
  assert.ok([2, 3].some((y) => column.indexes[y * 8 + 4] === 1), 'error accumulates down a column');
});

// Independent reader for what writeGifHeader/writeGifFrame produce: walks the
// byte stream, undoes GIF LZW and reports each frame's rectangle, disposal
// and pixels.
function readGifFrames(bytes) {
  let at = 13;
  while (!(bytes[at] === 0x21 && bytes[at + 1] === 0xf9)) at++;
  const frames = [];
  while (bytes[at] !== 0x3b) {
    assert.deepEqual([...bytes.slice(at, at + 3)], [0x21, 0xf9, 0x04], 'graphic control extension');
    const frame = {
      disposal: (bytes[at + 3] >> 2) & 7,
      transparent: bytes[at + 3] & 1,
      transparentIndex: bytes[at + 6],
    };
    at += 8;
    assert.equal(bytes[at], 0x2c, 'image separator');
    frame.left = bytes[at + 1] | (bytes[at + 2] << 8);
    frame.top = bytes[at + 3] | (bytes[at + 4] << 8);
    frame.width = bytes[at + 5] | (bytes[at + 6] << 8);
    frame.height = bytes[at + 7] | (bytes[at + 8] << 8);
    at += 9;
    assert.equal(bytes[at++], 0, 'no local colour table');
    const minCodeSize = bytes[at++];
    const data = [];
    for (let size = bytes[at++]; size; size = bytes[at++]) {
      data.push(...bytes.subarray(at, at + size));
      at += size;
    }
    frame.pixels = decodeGifLzw(data, minCodeSize);
    frames.push(frame);
  }
  return { trailer: bytes[at], frames };
}

function decodeGifLzw(data, minCodeSize) {
  const clear = 1 << minCodeSize;
  const stop = clear + 1;
  let size = minCodeSize + 1;
  let table = new Map();
  let next = stop + 1;
  let previousCode = null;
  let buffer = 0;
  let bits = 0;
  let position = 0;
  const out = [];
  const take = () => {
    while (bits < size) {
      buffer |= data[position++] << bits;
      bits += 8;
    }
    const code = buffer & ((1 << size) - 1);
    buffer >>>= size;
    bits -= size;
    return code;
  };
  const expand = (code) => {
    const codes = [];
    while (code > stop) {
      codes.push(table.get(code).last);
      code = table.get(code).first;
    }
    codes.push(code);
    return codes.reverse();
  };
  for (let code = take(); code !== stop; code = take()) {
    if (code === clear) {
      size = minCodeSize + 1;
      table = new Map();
      next = stop + 1;
      previousCode = null;
      continue;
    }
    // A code the encoder defined and used back to back expands to the
    // previous output plus its own first index.
    const codes = code === next ? [...expand(previousCode), expand(previousCode)[0]] : expand(code);
    if (previousCode !== null) table.set(next++, { first: previousCode, last: codes[0] });
    previousCode = code;
    out.push(...codes);
    if (next === (1 << size) && size < 12) size++;
  }
  return out;
}

test('GIF frames carry only the rectangle that changed', () => {
  const { gifColorKey, writeGifHeader, writeGifFrame } = loadQuantizer();
  const palette = [0, 1, 2, 3].map((value) => gifColorKey(value * 60, value * 60, value * 60));
  const width = 4;
  const height = 3;
  const same = new Uint8Array(width * height).fill(1);
  const single = new Uint8Array(same);
  single[5] = 2;                 // pixel (1, 1)
  const spread = new Uint8Array(same);
  spread[0] = 3;                 // pixel (0, 0)
  spread[11] = 3;                // pixel (3, 2)
  const erased = new Uint8Array(same);
  erased[5] = 0;                 // an opaque pixel becomes transparent
  const last = new Uint8Array(same);
  last[5] = 3;
  const bytes = [];
  writeGifHeader(bytes, width, height, palette);
  assert.equal(String.fromCharCode(...bytes.slice(0, 6)), 'GIF89a');
  assert.equal(bytes[10], 0x80 | 0x70 | 0x07);
  const frames = [[same, null], [same, same], [single, same], [spread, single], [erased, spread], [last, erased, true]];
  for (const [indexes, previous, clears] of frames) writeGifFrame(bytes, width, height, 7, indexes, previous, clears);
  bytes.push(0x3b);
  const read = readGifFrames(new Uint8Array(bytes));
  assert.equal(read.trailer, 0x3b);
  const rect = (frame) => [frame.left, frame.top, frame.width, frame.height];
  assert.equal(read.frames.length, 6);
  for (const frame of read.frames) {
    assert.equal(frame.transparent, 1);
    assert.equal(frame.transparentIndex, 0);
  }
  for (const frame of read.frames.slice(0, 5)) assert.equal(frame.disposal, 1);
  // First frame: the whole canvas.
  assert.deepEqual(rect(read.frames[0]), [0, 0, 4, 3]);
  assert.deepEqual(read.frames[0].pixels, [...same]);
  // Nothing changed: one transparent pixel keeps the frame's delay.
  assert.deepEqual(rect(read.frames[1]), [0, 0, 1, 1]);
  assert.deepEqual(read.frames[1].pixels, [0]);
  // One pixel: its own 1x1 rectangle.
  assert.deepEqual(rect(read.frames[2]), [1, 1, 1, 1]);
  assert.deepEqual(read.frames[2].pixels, [2]);
  // Two far-apart pixels and the one the previous frame had repainted: their
  // bounding box, transparent wherever the pixel kept its colour.
  assert.deepEqual(rect(read.frames[3]), [0, 0, 4, 3]);
  assert.deepEqual(read.frames[3].pixels, [3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 3]);
  // A pixel that turns transparent cannot erase what is on screen, so that
  // frame is written whole.
  assert.deepEqual(rect(read.frames[4]), [0, 0, 4, 3]);
  assert.deepEqual(read.frames[4].pixels, [...erased]);
  // A frame asked to clear restores its rectangle to the background after use.
  assert.deepEqual(rect(read.frames[5]), [0, 0, 4, 3]);
  assert.deepEqual(read.frames[5].pixels, [...last]);
  assert.equal(read.frames[5].disposal, 2);
});
