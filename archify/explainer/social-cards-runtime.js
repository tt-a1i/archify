(() => {
  const byId = id => document.getElementById(id);
  const { labels, media } = JSON.parse(byId('card-data').textContent);
  const root = document.documentElement;
  const pages = [...document.querySelectorAll('.social-card')];
  const prev = byId('cards-prev'), next = byId('cards-next');
  const theme = byId('cards-theme'), preset = byId('cards-preset');
  const png = byId('cards-png'), all = byId('cards-all'), status = byId('cards-status');
  const serializer = new XMLSerializer();
  const fonts = Promise.all(['JetBrains Mono', 'Excalifont'].map(name => document.fonts.load('600 40px "' + name + '"')));
  let current = 0;

  function standalone(svg) {
    const colors = [...byId('card-colors').sheet.cssRules].find(rule => root.matches(rule.selectorText));
    const style = document.createElementNS(svg.namespaceURI, 'style');
    style.textContent = [byId('card-fonts').textContent, colors.cssText, byId('card-styles').textContent].join('\n');
    svg.prepend(style);
    svg.dataset.theme = root.dataset.theme;
    svg.dataset.preset = root.dataset.preset;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serializer.serializeToString(svg));
  }

  function picture(url) {
    if (!url.startsWith('data:image/svg+xml;')) return url;
    const bytes = Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0));
    const svg = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'image/svg+xml').documentElement;
    if (svg.localName !== 'svg') throw Error('Invalid embedded figure.');
    return standalone(svg);
  }

  function embedFigures(page) {
    for (const image of page.querySelectorAll('image[data-media]')) {
      image.setAttribute('href', picture(media[image.dataset.media]));
    }
  }

  function fitText(page) {
    // A fallback font or a wide handwritten word may exceed the nominal
    // advance. Only tighten those individual lines, keeping page breaks fixed.
    const hidden = page.hasAttribute('hidden');
    page.removeAttribute('hidden');
    const lines = [...page.querySelectorAll('text[data-width]')];
    for (const line of lines) line.removeAttribute('textLength');
    const wide = lines.filter(line => line.getComputedTextLength() > Number(line.dataset.width));
    for (const line of wide) {
      line.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      line.setAttribute('textLength', line.dataset.width);
    }
    page.toggleAttribute('hidden', hidden);
  }

  function show(index) {
    // Only the visible page keeps a copy of each styled, font-embedded SVG.
    const previous = pages[current];
    previous.setAttribute('hidden', '');
    for (const image of previous.querySelectorAll('image')) image.removeAttribute('href');
    current = Math.min(pages.length - 1, Math.max(0, index));
    const page = pages[current];
    page.removeAttribute('hidden');
    prev.disabled = current === 0;
    next.disabled = current === pages.length - 1;
    byId('cards-count').textContent = (current + 1) + ' / ' + pages.length;
    theme.textContent = labels[root.dataset.theme];
    theme.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
    embedFigures(page);
    fitText(page);
  }

  async function exportPNG(index = current) {
    await fonts;
    const page = pages[index];
    if (!page) throw RangeError('Unknown card.');
    if (page.hasAttribute('hidden')) fitText(page);
    const copy = page.cloneNode(true);
    if (copy.hasAttribute('hidden')) {
      copy.removeAttribute('hidden');
      embedFigures(copy);
    }
    const image = new Image();
    image.src = standalone(copy);
    const canvas = document.createElement('canvas');
    try {
      await image.decode();
      // Render the vector directly at twice the 540 × 720 preview size.
      canvas.width = page.viewBox.baseVal.width;
      canvas.height = page.viewBox.baseVal.height;
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) => canvas.toBlob(blob =>
        blob ? resolve(blob) : reject(Error('PNG encoding failed.')), 'image/png'));
    } finally {
      image.src = '';
      canvas.width = canvas.height = 1;
    }
  }

  const filename = i => 'card-' + String(i + 1).padStart(2, '0') + '.png';

  // PNG is already compressed. A single stored ZIP avoids browser limits on
  // multiple downloads, and only one card needs a live canvas at a time.
  async function archive() {
    if (pages.length >= 65535) throw Error('Too many cards for a ZIP32 archive.');
    const table = Uint32Array.from({ length: 256 }, (_, i) => {
      for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
      return i;
    });
    const files = [], directory = [];
    let offset = 0, size = 0;
    for (let i = 0; i < pages.length; i++) {
      status.textContent = labels.saving + ' ' + (i + 1) + ' / ' + pages.length;
      const bytes = new Uint8Array(await (await exportPNG(i)).arrayBuffer());
      const name = new TextEncoder().encode(filename(i));
      let crc = 0xffffffff;
      for (const byte of bytes) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255];
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(12, 33, true);
      local.setUint32(14, ~crc, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, name.length, true);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      new Uint8Array(entry.buffer).set(new Uint8Array(local.buffer, 4), 6);
      entry.setUint32(42, offset, true);
      files.push(local, name, bytes);
      directory.push(entry, name);
      offset += local.byteLength + name.length + bytes.length;
      size += entry.byteLength + name.length;
      if (offset + size > 0xffffffff) throw Error('Cards exceed the ZIP32 size limit.');
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, pages.length, true);
    end.setUint16(10, pages.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, offset, true);
    return new Blob([...files, ...directory, end], { type: 'application/zip' });
  }

  async function download(every) {
    const index = current;
    theme.disabled = preset.disabled = png.disabled = all.disabled = true;
    status.textContent = labels.saving;
    try {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await (every ? archive() : exportPNG(index)));
      link.download = every ? 'cards.zip' : filename(index);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      theme.disabled = preset.disabled = png.disabled = all.disabled = false;
    }
  }

  prev.onclick = () => show(current - 1);
  next.onclick = () => show(current + 1);
  theme.onclick = () => {
    root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    show(current);
  };
  preset.onchange = () => {
    root.dataset.preset = preset.value;
    show(current);
  };
  png.onclick = () => download(false);
  all.onclick = () => download(true);
  document.addEventListener('keydown', event => {
    if (event.target === preset || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const index = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: pages.length - 1 }[event.key];
    if (typeof index !== 'number') return;
    event.preventDefault();
    show(index);
  });
  let start;
  byId('cards').onpointerdown = event => { if (event.isPrimary) start = event.clientX; };
  byId('cards').onpointerup = event => {
    if (event.isPrimary && Math.abs(event.clientX - start) > 45) show(current + (event.clientX < start ? 1 : -1));
    start = undefined;
  };
  show(0);
  window.ArchifySocialCards = { exportPNG, count: pages.length, ready: fonts.then(() => fitText(pages[current])) };
})();
