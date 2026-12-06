(function () {
  var root = document.documentElement;
  var config = JSON.parse(document.getElementById('cc-search-config').textContent);
  var form = document.getElementById('cc-search');
  var input = document.getElementById('cc-q');
  var count = document.getElementById('cc-count');
  var empty = document.getElementById('cc-empty');
  var tools = document.getElementById('cw-tools');
  var chips = Array.prototype.slice.call(document.querySelectorAll('.cw-chip'));
  var tiles = Array.prototype.slice.call(document.querySelectorAll('.cc-tile'));
  var motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  var people = tiles.map(function (tile) {
    return { tile: tile, key: tile.dataset.login.toLowerCase(), no: Number(tile.dataset.no), domain: tile.dataset.domain };
  });
  var domain = '';

  // ---------- theme (shared with the main site) ----------
  var toggle = document.querySelector('[data-theme-toggle]');
  var meta = document.querySelector('meta[name="theme-color"]');
  function syncTheme() {
    var dark = root.getAttribute('data-theme') === 'dark';
    if (meta) meta.setAttribute('content', dark ? '#07080a' : '#f5f6f3');
    if (toggle) toggle.setAttribute('aria-pressed', String(dark));
  }
  if (toggle) toggle.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('archify-site-theme', next); } catch (_) {}
    syncTheme();
  });
  syncTheme();

  // ---------- flip ----------
  var soloData = new WeakMap();
  function dataOf(tile) {
    if (!soloData.has(tile)) soloData.set(tile, JSON.parse(tile.dataset.solo));
    return soloData.get(tile);
  }
  function ensureBack(tile) {
    var back = tile.querySelector('.cw-back');
    if (back.querySelector('.cw-facts')) return;
    var data = dataOf(tile);
    var isAuthor = tile.hasAttribute('data-author');
    var fragment = document.createDocumentFragment();
    var facts = document.createElement('dl');
    facts.className = 'cw-facts';
    [[config.back.prs, data.prs], [config.back.releases, data.releases], [config.back.since, data.since], [isAuthor ? config.back.firstCommit : config.back.first, data.first]].forEach(function (fact) {
      var div = document.createElement('div');
      var dt = document.createElement('dt');
      var dd = document.createElement('dd');
      dt.textContent = fact[0];
      dd.textContent = fact[1];
      div.appendChild(dt);
      div.appendChild(dd);
      facts.appendChild(div);
    });
    fragment.appendChild(facts);
    var mods = document.createElement('ul');
    mods.className = 'cw-mods';
    data.mods.slice(0, isAuthor ? 5 : 3).forEach(function (item) {
      var domain = config.domains[item[0]];
      var li = document.createElement('li');
      li.setAttribute('style', '--c:' + domain.color + ';--w:' + (item[1] / data.prs * 100).toFixed(1) + '%');
      var name = document.createElement('span');
      var count = document.createElement('b');
      name.textContent = domain.name;
      count.textContent = item[1];
      li.appendChild(name);
      li.appendChild(count);
      mods.appendChild(li);
    });
    fragment.appendChild(mods);
    if (data.pulls.length) {
      var latest = document.createElement('p');
      latest.className = 'cw-latest';
      var label = document.createElement('span');
      label.textContent = config.back.latest + ' · #' + data.pulls[0][0];
      latest.appendChild(label);
      latest.appendChild(document.createTextNode(data.pulls[0][1]));
      fragment.appendChild(latest);
    }
    back.insertBefore(fragment, back.querySelector('.cw-actions'));
    // Commit the empty bars before the flip so their width transition still plays.
    void back.offsetWidth;
  }
  function setFlipped(tile, on, focus) {
    if (tile.classList.contains('is-flipped') === on) return;
    if (on) ensureBack(tile);
    var front = tile.querySelector('.cw-front');
    var back = tile.querySelector('.cw-back');
    tile.classList.toggle('is-flipped', on);
    front.setAttribute('aria-pressed', String(on));
    back.inert = !on;
    front.tabIndex = on ? -1 : 0;
    if (focus) (on ? back.querySelector('.cw-btn') : front).focus({ preventScroll: true });
  }
  function flipOnly(tile, focus) {
    tiles.forEach(function (other) { if (other !== tile) setFlipped(other, false); });
    setFlipped(tile, true, focus);
  }
  tiles.forEach(function (tile) {
    var front = tile.querySelector('.cw-front');
    var back = tile.querySelector('.cw-back');
    // In the wall a card opens its spotlight; the spotlight card itself flips.
    // With JS the link acts as the spotlight/flip toggle; without JS it stays a plain link.
    front.setAttribute('role', 'button');
    front.setAttribute('aria-pressed', 'false');
    front.addEventListener('click', function (event) {
      // Modified or middle clicks keep the link's own behaviour (open the card page in a new tab).
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      if (tile.classList.contains('is-solo')) flipOnly(tile, event.detail === 0);
      else openSolo(tile);
    });
    front.addEventListener('keydown', function (event) {
      // It acts as a button, so Space activates it like Enter (opening the spotlight or flipping).
      if (event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) front.click();
    });
    tile.querySelector('.cw-unflip').addEventListener('click', function (event) { setFlipped(tile, false, event.detail === 0); });
    // Clicking the back's empty space turns the card over again; its links still navigate.
    back.addEventListener('click', function (event) {
      if (!event.target.closest('a, button')) setFlipped(tile, false);
    });
    back.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') setFlipped(tile, false, true);
    });

    // ---------- tilt + foil ----------
    if (!hover || !motion) return;
    var card = tile.querySelector('.cw-card');
    var frame = 0;
    tile.addEventListener('pointermove', function (event) {
      var rect = card.getBoundingClientRect();
      var x = (event.clientX - rect.left) / rect.width;
      var y = (event.clientY - rect.top) / rect.height;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(function () {
        var flipped = tile.classList.contains('is-flipped');
        var strength = tile.classList.contains('is-author') ? 7 : 11;
        tile.classList.add('is-tilting');
        card.style.setProperty('--rx', ((0.5 - y) * strength).toFixed(2) + 'deg');
        card.style.setProperty('--ry', ((x - 0.5) * strength * (flipped ? -1 : 1)).toFixed(2) + 'deg');
        card.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
        card.style.setProperty('--my', (y * 100).toFixed(1) + '%');
        card.style.setProperty('--hover', '1');
      });
    });
    tile.addEventListener('pointerleave', function () {
      cancelAnimationFrame(frame);
      tile.classList.remove('is-tilting');
      ['--rx', '--ry', '--mx', '--my', '--hover'].forEach(function (name) { card.style.removeProperty(name); });
    });
  });
  document.addEventListener('click', function (event) {
    if (!event.target.closest('.cc-tile')) tiles.forEach(function (tile) { setFlipped(tile, false); });
  });

  // ---------- hero fan parallax + wall spotlight ----------
  var fan = document.getElementById('cw-fan');
  var grid = document.getElementById('cw-grid');
  if (hover && motion) {
    var hero = fan && fan.parentNode;
    if (hero) {
      hero.addEventListener('pointermove', function (event) {
        var rect = fan.getBoundingClientRect();
        fan.style.setProperty('--px', Math.max(-1, Math.min(1, (event.clientX - rect.left) / rect.width * 2 - 1)).toFixed(3));
        fan.style.setProperty('--py', Math.max(-1, Math.min(1, (event.clientY - rect.top) / rect.height * 2 - 1)).toFixed(3));
      });
      hero.addEventListener('pointerleave', function () { fan.style.setProperty('--px', '0'); fan.style.setProperty('--py', '0'); });
    }
    grid.addEventListener('pointermove', function (event) {
      var rect = grid.getBoundingClientRect();
      var tile = event.target.closest('.cc-tile');
      grid.style.setProperty('--sx', (event.clientX - rect.left + 60) + 'px');
      grid.style.setProperty('--sy', (event.clientY - rect.top + 60) + 'px');
      grid.style.setProperty('--spot', '1');
      if (tile) grid.style.setProperty('--accent', tile.dataset.accent);
    });
    grid.addEventListener('pointerleave', function () { grid.style.setProperty('--spot', '0'); });
  }

  // ---------- offscreen ambient motion ----------
  if (motion && 'IntersectionObserver' in window) {
    var ambient = tiles.concat([fan, document.querySelector('.cw-hero'), document.querySelector('.cw-aurora')]).filter(Boolean);
    var ambientVisible = new Map();
    function syncAmbient(node) { node.classList.toggle('cw-paused', !ambientVisible.get(node) || document.hidden); }
    var ambientObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        ambientVisible.set(entry.target, entry.isIntersecting);
        syncAmbient(entry.target);
      });
    }, { rootMargin: '0px' });
    ambient.forEach(function (node) { ambientVisible.set(node, false); ambientObserver.observe(node); });
    document.addEventListener('visibilitychange', function () { ambient.forEach(syncAmbient); });
  }

  // ---------- reveal ----------
  function reveal(list) {
    if (!motion || !('IntersectionObserver' in window)) { list.forEach(function (tile) { tile.classList.add('is-in'); }); return; }
    var batch = 0, timer = 0;
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.style.setProperty('--d', Math.min(batch++, 14) * 45 + 'ms');
        entry.target.classList.add('is-in');
        observer.unobserve(entry.target);
      });
      clearTimeout(timer);
      timer = setTimeout(function () { batch = 0; }, 120);
    }, { rootMargin: '0px 0px -6% 0px' });
    list.forEach(function (tile) { tile.classList.remove('is-in'); tile.style.removeProperty('--d'); observer.observe(tile); });
  }

  // ---------- counters ----------
  if (motion) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-count]'), function (node) {
      var target = Number(node.dataset.count), start = performance.now(), duration = 1400;
      node.textContent = '0';
      (function step(now) {
        var t = Math.min(1, (now - start) / duration);
        node.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 4))));
        if (t < 1) requestAnimationFrame(step);
      })(start);
    });
  }

  // ---------- search + module filter ----------
  function find(query) {
    var q = query.trim().replace(/^@/, '').toLowerCase();
    var digits = /^(?:no\.?\s*)?0*(\d{1,4})$/.exec(q);
    var list = people.filter(function (person) {
      if (domain && person.domain !== domain) return false;
      return !q || person.key.indexOf(q) !== -1 || (digits && person.no === Number(digits[1]));
    });
    // A full login or card number names one person: show that card alone.
    var exact = q && list.filter(function (person) { return person.key === q || (digits && person.no === Number(digits[1])); });
    return exact && exact.length === 1 ? exact : list;
  }
  function setDomain(key) {
    domain = chips.some(function (chip) { return chip.dataset.domain === key; }) ? key : '';
    chips.forEach(function (chip) { chip.setAttribute('aria-pressed', String(chip.dataset.domain === domain)); });
  }
  function openSolo(tile) {
    input.value = tile.dataset.login;
    // The spotlight shows one card; the filter it came from stays in the previous history entry.
    setDomain('');
    apply(true, true);
    window.scrollTo({ top: 0, behavior: motion ? 'smooth' : 'auto' });
    tile.querySelector('.cw-front').focus({ preventScroll: true });
  }
  // ---------- solo spotlight: one match becomes the page's subject ----------
  var solo = document.getElementById('cw-solo');
  var soloOf = null;
  function fill(id, text) { document.getElementById(id).textContent = text; }
  function setSolo(person) {
    if (soloOf === person) return;
    if (soloOf) soloOf.tile.classList.remove('is-solo');
    soloOf = person;
    grid.classList.toggle('is-solo', !!person);
    solo.hidden = !person;
    if (!person) { grid.style.removeProperty('--solo'); return; }
    var tile = person.tile;
    var data = dataOf(tile);
    var isAuthor = tile.hasAttribute('data-author');
    var accent = tile.dataset.accent;
    tile.classList.add('is-solo');
    setFlipped(tile, false);
    grid.style.setProperty('--solo', accent);
    solo.style.setProperty('--accent', accent);
    fill('cw-solo-no', 'No. ' + ('000' + person.no).slice(-4));
    fill('cw-solo-title', data.title);
    fill('cw-solo-rank', config.rank.replace('{n}', tile.dataset.rank));
    fill('cw-solo-login', tile.dataset.login);
    var unit = function (pair, n) { return pair[n === 1 ? 0 : 1]; };
    fill('cw-solo-summary', (isAuthor ? config.authorSummary : config.summary)
      .replace('{prs}', data.prs).replace('{prUnit}', unit(config.units.pr, data.prs))
      .replace('{releases}', data.releases).replace('{releaseUnit}', unit(config.units.release, data.releases))
      .replace('{since}', data.since).replace('{first}', data.first).replace(/\s+/g, ' '));
    var mods = document.getElementById('cw-solo-mods');
    mods.textContent = '';
    data.mods.forEach(function (item) {
      var domain = config.domains[item[0]];
      var li = document.createElement('li');
      li.style.setProperty('--c', domain.color);
      li.style.setProperty('--w', (item[1] / data.prs * 100).toFixed(1) + '%');
      li.innerHTML = '<span></span><b></b><i></i>';
      li.children[0].textContent = domain.name;
      li.children[1].textContent = item[1];
      mods.appendChild(li);
    });
    var pulls = document.getElementById('cw-solo-pulls');
    pulls.textContent = '';
    document.getElementById('cw-solo-pulls-block').hidden = !data.pulls.length;
    data.pulls.forEach(function (pull) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = config.repo + '/pull/' + pull[0];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.innerHTML = '<span></span><em></em><b></b>';
      a.children[0].textContent = '#' + pull[0];
      a.children[1].textContent = pull[2];
      a.children[2].textContent = pull[1];
      li.appendChild(a);
      pulls.appendChild(li);
    });
    var links = tile.querySelectorAll('.cw-actions a');
    var open = document.getElementById('cw-solo-open');
    open.href = isAuthor ? config.repo : links[0].getAttribute('href');
    open.textContent = isAuthor ? config.repoLabel : links[0].textContent;
    if (isAuthor) open.target = '_blank'; else open.removeAttribute('target');
    document.getElementById('cw-solo-github').href = links[links.length - 1].getAttribute('href');
    // Restart the entrance so the spotlight arrives as one move.
    solo.classList.remove('is-in');
    void solo.offsetWidth;
    solo.classList.add('is-in');
  }
  document.getElementById('cw-solo-clear').addEventListener('click', function () {
    input.value = '';
    setDomain('');
    apply(true);
    input.focus();
  });

  function apply(fromInput, push) {
    var query = input.value;
    var list = find(query);
    var visible = [];
    people.forEach(function (person) {
      var show = list.indexOf(person) !== -1;
      if (show && person.tile.hidden) visible.push(person.tile);
      person.tile.hidden = !show;
      if (!show) setFlipped(person.tile, false);
    });
    count.firstChild.textContent = list.length === config.total ? config.count.all : config.count.many.replace('{n}', list.length);
    empty.hidden = list.length > 0;
    if (!list.length) empty.textContent = config.none.replace('{q}', query.trim());
    document.body.classList.toggle('is-searching', !!query.trim());
    setSolo(query.trim() && list.length === 1 ? list[0] : null);
    if (visible.length) reveal(visible);
    if (fromInput) {
      var url = new URL(location.href);
      if (query.trim()) url.searchParams.set('q', query.trim()); else url.searchParams.delete('q');
      if (domain) url.searchParams.set('m', domain); else url.searchParams.delete('m');
      if (url.href !== location.href) history[push ? 'pushState' : 'replaceState'](null, '', url);
    }
    return list;
  }
  input.addEventListener('input', function () { apply(true); });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var list = apply(true);
    if (list.length === 1) list[0].tile.querySelector('.cw-front').focus({ preventScroll: true });
  });
  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      setDomain(chip.dataset.domain);
      apply(true);
    });
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && input.value && !event.target.closest('.cw-back')) {
      // Leaving the spotlight returns to all cards, like its own button; focus moves off the panel it hides.
      var inSolo = !!soloOf;
      var lostFocus = solo.contains(document.activeElement);
      input.value = '';
      if (inSolo) setDomain('');
      apply(true);
      if (lostFocus) input.focus();
      return;
    }
    if (event.key === '/' && document.activeElement !== input && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) {
      event.preventDefault();
      input.focus();
    }
  });

  if ('IntersectionObserver' in window) {
    var sentinel = document.createElement('div');
    tools.parentNode.insertBefore(sentinel, tools);
    new IntersectionObserver(function (entries) { tools.classList.toggle('is-stuck', !entries[0].isIntersecting); }).observe(sentinel);
  }

  function restore() {
    var params = new URL(location.href).searchParams;
    input.value = params.get('q') || '';
    setDomain(params.get('m') || '');
    apply(false);
  }
  window.addEventListener('popstate', restore);

  var start = new URL(location.href).searchParams;
  if (start.get('q') || start.get('m')) restore();
  reveal(tiles.filter(function (tile) { return !tile.hidden; }));
})();
