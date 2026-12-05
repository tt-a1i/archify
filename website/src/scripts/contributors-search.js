(function () {
  var config = JSON.parse(document.getElementById('cc-search-config').textContent);
  var form = document.getElementById('cc-search');
  var input = document.getElementById('cc-q');
  var count = document.getElementById('cc-count');
  var empty = document.getElementById('cc-empty');
  var match = document.getElementById('cc-match');
  var tiles = Array.prototype.slice.call(document.querySelectorAll('.cc-tile'));
  var people = tiles.map(function (tile) {
    return { tile: tile, login: tile.dataset.login, key: tile.dataset.login.toLowerCase(), no: Number(tile.dataset.no), href: tile.querySelector('a').getAttribute('href') };
  });
  var shown = null;

  function pad(no) { return ('000' + no).slice(-4); }

  function find(query) {
    var q = query.trim().replace(/^@/, '').toLowerCase();
    if (!q) return { q: q, list: people, exact: null };
    var digits = /^(?:no\.?\s*)?0*(\d{1,4})$/.exec(q);
    var list = people.filter(function (person) {
      return person.key.indexOf(q) !== -1 || (digits && person.no === Number(digits[1]));
    });
    var exact = people.filter(function (person) { return person.key === q || (digits && person.no === Number(digits[1])); })[0] || null;
    return { q: q, list: list, exact: exact || (list.length === 1 ? list[0] : null) };
  }

  // The matched contributor's card preview: the same 1200x630 image used for social previews.
  function showMatch(person) {
    shown = person;
    match.hidden = !person;
    if (!person) return;
    var data = person.tile.dataset;
    document.getElementById('cc-match-card').href = person.href;
    document.getElementById('cc-match-open').href = person.href;
    document.getElementById('cc-match-github').href = 'https://github.com/' + encodeURIComponent(person.login);
    // The author has no social image: show the inline card front instead.
    var isAuthor = 'author' in data;
    var image = document.getElementById('cc-match-image');
    var inline = document.getElementById('cc-match-svg');
    image.hidden = isAuthor;
    if (inline) inline.hidden = !isAuthor;
    if (!isAuthor) image.src = 'assets/contributors/' + data.slug + '.jpg';
    image.alt = person.login;
    document.getElementById('cc-match-open').hidden = isAuthor;
    document.getElementById('cc-match-no').textContent = 'No. ' + pad(person.no);
    document.getElementById('cc-match-login').textContent = person.login;
    document.getElementById('cc-match-title').textContent = data.title;
    document.getElementById('cc-match-prs').textContent = data.prs;
    match.style.setProperty('--accent', person.tile.style.getPropertyValue('--accent'));
  }

  function run(syncUrl) {
    var result = find(input.value);
    var visible = {};
    result.list.forEach(function (person) { visible[person.key] = true; });
    people.forEach(function (person) { person.tile.hidden = !visible[person.key]; });
    var n = result.list.length;
    count.textContent = n === config.total ? config.count.all : n === 1 ? config.count.one : config.count.many.replace('{n}', n);
    count.hidden = n === 0;
    empty.hidden = n !== 0;
    if (!n) empty.textContent = config.none.replace('{q}', input.value.trim());
    showMatch(result.q ? result.exact : null);
    if (syncUrl) {
      var url = new URL(window.location.href);
      if (result.q) url.searchParams.set('q', input.value.trim()); else url.searchParams.delete('q');
      try { window.history.replaceState(window.history.state, '', url.href); } catch (_) {}
    }
  }

  input.addEventListener('input', function () { run(true); });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (shown) window.location.href = shown.href;
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === '/' && document.activeElement !== input && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
      event.preventDefault();
      input.focus();
    }
  });

  var initial = new URL(window.location.href).searchParams.get('q');
  if (initial) {
    input.value = initial;
    run(false);
    // Arriving from the homepage form: Enter (or a tap) opens the matched card.
    if (shown) document.getElementById('cc-match-open').focus({ preventScroll: true });
  }
})();
