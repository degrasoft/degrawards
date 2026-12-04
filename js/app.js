/*
 * «Деградач» — премия сообщества, 2026.
 * Статический фронтенд: рендер номинаций из JSON, штампы, печатная машинка, календарь.
 * Приёма голосов здесь нет и не будет — это зона бэкенда (см. docs/BACKEND_SPEC.md).
 */
(function () {
  'use strict';

  var CFG = window.DEG || {};
  var REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var TYPE_SPEED  = Number(CFG.typeSpeed)  || 26;   // мс на символ
  var TYPE_JITTER = 34;                            // случайный разброс — «живая» машинка
  var NOMINEE_GAP = Number(CFG.typeStagger) || 150; // пауза между номинантами
  var STAMP_DELAY = 300;                           // пауза после штампа перед печатью

  /* ---------- утилиты ---------- */

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function apiBase() {
    /* ?api=http://localhost:3000 — локальные тесты без правки конфига */
    var m = /[?&]api=([^&]+)/.exec(window.location.search);
    return decodeURIComponent(m ? m[1] : String(CFG.apiBaseUrl || '')).replace(/\/+$/, '');
  }

  /* ---------- заглушка «скоро» (до старта голосования) ---------- */

  function holdingActive() {
    var until = CFG.holding && CFG.holding.until ? Date.parse(CFG.holding.until) : NaN;
    if (!until) return false;
    var bypass = /[?&]preview/.test(window.location.search);
    return !bypass && Date.now() < until;
  }

  function showHolding() {
    var box = document.getElementById('holding');
    if (!box) return;
    var cfg = CFG.holding || {};
    var stamp = document.getElementById('holdingStamp');
    if (stamp) {
      stamp.textContent = cfg.text || 'Скоро что-то будет…';
      setTimeout(function () { stamp.classList.add('is-stamped'); }, 650);
    }
    box.removeAttribute('hidden');
    document.body.classList.add('is-holding');
    document.title = 'Деградач — скоро что-то будет…';
  }

  /* ---------- календарь ---------- */

  function computeActiveStageId() {
    var stages = CFG.stages || [];
    var now = Date.now();
    for (var i = 0; i < stages.length; i++) {
      if (!stages[i].until || Date.parse(stages[i].until) >= now) return stages[i].id;
    }
    return stages.length ? stages[stages.length - 1].id : null;
  }

  function renderTimeline(activeId) {
    var host = document.getElementById('timeline');
    var stages = CFG.stages || [];
    if (!host || !stages.length) return;
    host.innerHTML = '';
    var activeSeen = false;
    stages.forEach(function (s, i) {
      var item = el('div', 'tl__item');
      item.appendChild(el('span', 'tl__num', String(i + 1).padStart(2, '0')));
      item.appendChild(el('span', 'tl__label', s.label || ''));
      item.appendChild(el('span', 'tl__dates', s.dates || ''));
      if (s.id === activeId) { item.classList.add('is-active'); activeSeen = true; }
      else if (activeSeen)   { item.classList.add('is-upcoming'); }
      else                   { item.classList.add('is-done'); }
      host.appendChild(item);
    });
  }

  /* ---------- ссылка на голосование ---------- */

  function updateVoteSection(activeId, voteUrl) {
    var hint = document.getElementById('voteHint');
    if (!hint) return;
    if (activeId === 'applications') hint.textContent = 'Голосование стартует 10 декабря — здесь, на этой странице.';
    else if (activeId === 'moderation') hint.textContent = 'Жюри заканчивает шортлист — голосование откроется 10 декабря.';
    else if (activeId === 'voting') hint.textContent = 'Голосование идёт прямо здесь — отмечай и отправляй.';
    else if (activeId === 'results') hint.textContent = 'Голосование закрыто. Итоги — ниже.';
  }

  /* ---------- данные ---------- */

  function loadState() {
    if (CFG.dataSource !== 'api' || !apiBase()) return Promise.resolve(null);
    return fetch(apiBase() + '/api/state')
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function loadCategories() {
    var url = (CFG.dataSource === 'api' && apiBase())
      ? apiBase() + '/api/categories'
      : 'data/nominees.json';
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' · ' + url);
      return res.json();
    });
  }

  function loadResults() {
    if (CFG.dataSource !== 'api' || !apiBase()) return Promise.resolve(null);
    return fetch(apiBase() + '/api/results')
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  /* ---------- номинации ---------- */

  function renderCategories(data) {
    var host = document.getElementById('nominations');
    if (!host) return;
    var cats = (data && data.categories) || [];

    if (data && data.source === 'demo') {
      host.appendChild(el('p', 'demo-note',
        'Демо-номинанты: финальный шортлист объявим 10 декабря, после модерации жюри.'));
    }
    if (!cats.length) {
      host.appendChild(el('p', 'js-warn', 'Список номинаций пуст — заполни data/nominees.json.'));
      return;
    }

    cats.forEach(function (cat) {
      var art = el('article', 'category');
      art.id = 'cat-' + (cat.id || '');

      var head = el('div', 'category__head');
      head.appendChild(el('h2', 'stamp', cat.title || ''));
      if (cat.note) head.appendChild(el('p', 'category__note', cat.note));
      art.appendChild(head);

      var list = el('ol', 'nominees');
      (cat.nominees || []).forEach(function (n, i) {
        var li = el('li', 'nominee');
        li.appendChild(el('span', 'nominee__num', String(i + 1).padStart(2, '0')));
        var body = el('div', 'nominee__body');
        var name = el('span', 'nominee__name');
        name.setAttribute('data-name', n.name || '');
        body.appendChild(name);
        if (n.note) body.appendChild(el('span', 'nominee__note', '— ' + n.note));
        li.appendChild(body);
        list.appendChild(li);
      });
      art.appendChild(list);
      host.appendChild(art);
    });

    observeCategories();
  }

  /* ---------- анимации: штамп и печатная машинка ---------- */

  /* Глобальная очередь: категории играют строго по очереди,
   * даже если в экран попало несколько сразу.
   * Прежде IntersectionObserver запускал печать всех видимых
   * категорий параллельно — теперь они выстраиваются в очередь. */
  var playQueue = Promise.resolve();
  function enqueueCategory(art) {
    playQueue = playQueue.then(function () { return playCategory(art); });
  }

  function typeInto(node, text) {
    return new Promise(function (resolve) {
      if (REDUCED || !text) { node.textContent = text || ''; return resolve(); }
      var i = 0;
      (function tick() {
        i += 1;
        node.textContent = text.slice(0, i);
        if (i >= text.length) return resolve();
        setTimeout(tick, TYPE_SPEED + Math.random() * TYPE_JITTER);
      })();
    });
  }

  async function playCategory(art) {
    var stamp = art.querySelector('.stamp');
    if (stamp) stamp.classList.add('is-stamped');

    var items = Array.prototype.slice.call(art.querySelectorAll('.nominee'));

    if (REDUCED) {
      items.forEach(function (li) {
        var nameEl = li.querySelector('.nominee__name');
        nameEl.textContent = nameEl.getAttribute('data-name') || '';
        li.classList.add('is-done');
      });
      return;
    }

    await wait(STAMP_DELAY);
    for (var k = 0; k < items.length; k++) {
      var li = items[k];
      var nameEl = li.querySelector('.nominee__name');
      li.classList.add('is-typing');
      await typeInto(nameEl, nameEl.getAttribute('data-name') || '');
      li.classList.remove('is-typing');
      li.classList.add('is-done');
      await wait(NOMINEE_GAP);
    }
  }

  function observeCategories() {
    var cats = Array.prototype.slice.call(document.querySelectorAll('.category'));
    if (!cats.length) return;
    if (REDUCED || !('IntersectionObserver' in window)) {
      cats.forEach(playCategory);
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { io.unobserve(en.target); enqueueCategory(en.target); }
      });
    }, { threshold: 0.25, rootMargin: '0px 0px -6% 0px' });
    cats.forEach(function (c) { io.observe(c); });
  }

  /* ---------- итоги (появятся, когда будет бэкенд) ---------- */

  function renderResults(data) {
    var box = document.getElementById('resultsList');
    var text = document.getElementById('resultsText');
    if (!box || !data || !data.categories) return;
    box.innerHTML = '';
    data.categories.forEach(function (c) {
      if (!c.winner) return;
      var row = el('div', 'result');
      row.appendChild(el('span', 'result__cat', c.title || ''));
      row.appendChild(el('span', 'result__name', c.winner.name || ''));
      box.appendChild(row);
    });
    if (text && box.children.length) {
      text.textContent = 'Итоги голосования' + (data.year ? ' ' + data.year + ' года' : '') + '.';
    }
  }

  /* ---------- запуск ---------- */

  async function main() {
    if (holdingActive()) { showHolding(); return; }

    var state = await loadState();
    var activeId = (state && state.stage) || computeActiveStageId();

    renderTimeline(activeId);
    updateVoteSection(activeId, null);

    if (activeId === 'results' && !state) {
      var t = document.getElementById('resultsText');
      if (t) t.textContent = 'Итоги подводятся — зайди чуть позже.';
    }

    var data = null;
    try {
      data = await loadCategories();
    } catch (err) {
      var host = document.getElementById('nominations');
      if (host) host.appendChild(el('p', 'js-warn', 'Не удалось загрузить номинации: ' + err.message));
    }

    if (data) renderCategories(data);

    /* данные для бюллетеня (js/ballot.js подхватит после DOMContentLoaded) */
    window.DEG_STATE = state || {};
    window.DEG_CATEGORIES = (data && data.categories) || [];

    if (activeId === 'results' && state) {
      renderResults(await loadResults());
    }
  }

  main();
})();
