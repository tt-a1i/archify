(function () {
  var config = JSON.parse(document.getElementById('cc-config').textContent);
  var card = document.getElementById('cc-card');
  var stage = document.getElementById('cc-stage');
  var hint = document.getElementById('cc-hint');
  var toastNode = document.getElementById('cc-toast');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var state = { rx: 0, ry: 0, trx: 0, try: 0, mx: 50, my: 50, tmx: 50, tmy: 50, hover: 0, thover: 0 };
  var frame = 0;
  var foils = card.querySelectorAll('[data-cc-foil]');
  window.requestAnimationFrame(function () { card.classList.add('cc-animate'); });

  function flipped() { return card.getAttribute('aria-pressed') === 'true'; }

  function tick() {
    state.rx += (state.trx - state.rx) * 0.12;
    state.ry += (state.try - state.ry) * 0.12;
    state.mx += (state.tmx - state.mx) * 0.2;
    state.my += (state.tmy - state.my) * 0.2;
    state.hover += (state.thover - state.hover) * 0.1;
    var x = flipped() ? 100 - state.mx : state.mx;
    card.style.setProperty('--rx', state.rx.toFixed(3) + 'deg');
    card.style.setProperty('--ry', state.ry.toFixed(3) + 'deg');
    card.style.setProperty('--mx', x.toFixed(2) + '%');
    card.style.setProperty('--gx', x.toFixed(2) + '%');
    card.style.setProperty('--my', state.my.toFixed(2) + '%');
    card.style.setProperty('--hover', state.hover.toFixed(3));
    // The foil band on the card number slides with the light.
    var shift = (state.mx - 50) * 4.2, lift = (state.my - 50) * 1.6;
    for (var i = 0; i < foils.length; i += 1) {
      foils[i].setAttribute('x1', (40 - shift).toFixed(1)); foils[i].setAttribute('x2', (330 - shift).toFixed(1));
      foils[i].setAttribute('y1', (150 - lift).toFixed(1)); foils[i].setAttribute('y2', (250 + lift).toFixed(1));
    }
    var moving = Math.abs(state.trx - state.rx) + Math.abs(state.try - state.ry) + Math.abs(state.thover - state.hover) + Math.abs(state.tmx - state.mx) + Math.abs(state.tmy - state.my);
    frame = moving < 0.01 ? 0 : window.requestAnimationFrame(tick);
  }
  function kick() { if (!frame) frame = window.requestAnimationFrame(tick); }

  card.addEventListener('pointermove', function (event) {
    var rect = card.getBoundingClientRect();
    var x = (event.clientX - rect.left) / rect.width;
    var y = (event.clientY - rect.top) / rect.height;
    state.tmx = x * 100; state.tmy = y * 100; state.thover = 1;
    if (!reduce) { state.try = (x - 0.5) * 16; state.trx = (0.5 - y) * 12; }
    var area = stage.getBoundingClientRect();
    hint.style.setProperty('--hx', (event.clientX - area.left + 16) + 'px');
    hint.style.setProperty('--hy', (event.clientY - area.top + 18) + 'px');
    stage.classList.toggle('is-hovering', event.pointerType === 'mouse');
    kick();
  });
  card.addEventListener('pointerleave', function () {
    state.trx = 0; state.try = 0; state.tmx = 50; state.tmy = 50; state.thover = 0;
    stage.classList.remove('is-hovering');
    kick();
  });
  card.addEventListener('click', function () {
    card.setAttribute('aria-pressed', String(!flipped()));
    kick();
  });

  var toastTimer = 0;
  function toast(message) {
    toastNode.textContent = message;
    toastNode.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { toastNode.classList.remove('is-visible'); }, 2200);
  }

  function asDataUrl(url) {
    return fetch(url).then(function (response) {
      if (!response.ok) throw new Error(response.status + ' ' + url);
      return response.blob();
    }).then(function (blob) {
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onload = function () { resolve(reader.result); };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    });
  }

  var fontFaces = null;
  function embeddedFonts() {
    if (!fontFaces) {
      fontFaces = Promise.all(config.fonts.map(function (font) {
        return asDataUrl(new URL(font.url, document.baseURI).href).then(function (data) {
          return '@font-face{font-family:"' + font.family + '";src:url(' + data + ') format("woff2");font-weight:' + font.weight + ';}';
        });
      })).then(function (rules) { return rules.join(''); }, function (error) {
        fontFaces = null; // let the next Save image retry the fonts
        throw error;
      });
    }
    return fontFaces;
  }

  // The exported PNG is the face currently shown, with fonts and avatar inlined
  // so the SVG renders identically as a detached image.
  function savePng() {
    toast(config.copy.saving);
    var face = document.querySelector(flipped() ? '#cc-back svg' : '#cc-front svg').cloneNode(true);
    face.setAttribute('width', '1712');
    face.setAttribute('height', '1080');
    face.querySelectorAll('[class]').forEach(function (node) { node.removeAttribute('class'); node.removeAttribute('style'); });
    var avatar = face.querySelector('[data-cc-avatar]');
    var avatarReady = avatar
      ? asDataUrl(avatar.getAttribute('href')).then(function (data) { avatar.setAttribute('href', data); }, function () { avatar.remove(); })
      : Promise.resolve();
    return Promise.all([embeddedFonts(), avatarReady]).then(function (results) {
      var style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
      style.textContent = results[0];
      face.insertBefore(style, face.firstChild);
      var image = new Image();
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(face));
      return image.decode().then(function () {
        var canvas = document.createElement('canvas');
        canvas.width = 1712; canvas.height = 1080;
        canvas.getContext('2d').drawImage(image, 0, 0, 1712, 1080);
        var link = document.createElement('a');
        link.download = config.filename + (flipped() ? '-back' : '') + '.png';
        link.href = canvas.toDataURL('image/png');
        link.click();
        toast(config.copy.saved);
      });
    });
  }

  document.getElementById('cc-save').addEventListener('click', function () {
    savePng().catch(function () { toast(config.copy.failed); });
  });
  document.getElementById('cc-copy').addEventListener('click', function () {
    var copied = function () { toast(config.copy.copied + ' · ' + config.url); };
    var manual = function () { toast(config.copy.manual + ' ' + config.url); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(config.url).then(copied, manual);
    else manual();
  });
})();
