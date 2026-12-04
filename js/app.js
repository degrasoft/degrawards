/*
 * «Деградач» — премия сообщества, 2026.
 * Статический фронтенд: рендер номинаций из JSON, штампы, печатная машинка, календарь.
 * Приёма голосов здесь нет и не будет — это зона бэкенда (см. docs/BACKEND_SPEC.md).
 */
(function () {
  'use strict';

  var CFG = window.DEG || {};
  var BASE_TITLE = document.title;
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

  /* короткая подпись ссылки-примера: hostname + хвост, не длинная простыня */
  function shortLabel(u) {
    var s = String(u || '');
    try {
      var x = new URL(s);
      var tail = (x.pathname + x.search).replace(/\/$/, '');
      var label = (x.hostname || '').replace(/^www\./, '') + (tail.length > 12 ? tail.slice(0, 10) + '…' : tail);
      return label.length > 28 ? label.slice(0, 26) + '…' : label;
    } catch (e) {
      return s.length > 24 ? s.slice(0, 22) + '…' : s;
    }
  }

  function apiBase() {
    /* ?api=http://localhost:3000 — локальные тесты без правки конфига */
    var m = /[?&]api=([^&]+)/.exec(window.location.search);
    return decodeURIComponent(m ? m[1] : String(CFG.apiBaseUrl || '')).replace(/\/+$/, '');
  }

  /* ---------- заглушка «скоро» (до старта голосования) ---------- */

  /* Бэкенд — источник истины: пока идёт приём заявок/модерация, заглушка стоит
   * до votingOpensAt из /api/state (жюри может сдвинуть расписание в панели —
   * сайт следует). Пока бэкенд не ответил — быстро показываем по конфигу,
   * чтобы страница не мигала; config.holding.until — резерв. */
  function holdingUntilMs(state) {
    if (state) {
      if (state.stage === 'voting' || state.stage === 'results') return 0;
      if (state.votingOpensAt) {
        var t = Date.parse(state.votingOpensAt);
        if (!isNaN(t)) return t;
      }
    }
    var c = CFG.holding && CFG.holding.until ? Date.parse(CFG.holding.until) : NaN;
    return isNaN(c) ? 0 : c;
  }

  function holdingBypassed() { return /[?&]preview/.test(window.location.search); }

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

  function hideHolding() {
    var box = document.getElementById('holding');
    if (!box) return;
    box.setAttribute('hidden', '');
    document.body.classList.remove('is-holding');
    document.title = BASE_TITLE;
  }

  /* ---------- календарь ---------- */

  var MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  function fmtDay(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.getDate() + ' ' + MONTHS_GEN[d.getMonth()];
  }

  /* «20–31 декабря», а при смене месяца — «30 декабря–5 января». */
  function fmtRange(a, b) {
    var da = new Date(a), db = new Date(b);
    if (isNaN(da) || isNaN(db)) return '';
    if (da.getMonth() === db.getMonth() && da.getFullYear() === db.getFullYear()) {
      return da.getDate() + '–' + db.getDate() + ' ' + MONTHS_GEN[db.getMonth()];
    }
    return fmtDay(a) + '–' + fmtDay(b);
  }

  function nextDay(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return null;
    return new Date(d.getTime() + 24 * 3600 * 1000);
  }

  /* Стадии берём из конфига (резерв), а при живом бэкенде даты и границы
   * перекрываем из /api/state → dates: жюри меняет расписание — календарь
   * на сайте обновляется сам. */
  function stagesFor(state) {
    var stages = (CFG.stages || []).map(function (s) {
      return { id: s.id, label: s.label, dates: s.dates, until: s.until };
    });
    var d = state && state.dates;
    if (!d || !d.votingStart || !d.votingEnd) return stages;
    var modEnd = d.moderationEnd || d.votingStart;
    stages.forEach(function (s) {
      if (s.id === 'applications' && d.applicationsEnd) {
        s.until = d.applicationsEnd;
        s.dates = 'до ' + fmtDay(d.applicationsEnd);
      } else if (s.id === 'moderation') {
        s.until = modEnd;
        s.dates = d.applicationsEnd
          ? fmtRange(nextDay(d.applicationsEnd), modEnd)
          : fmtDay(modEnd);
      } else if (s.id === 'voting') {
        s.until = d.votingEnd;
        s.dates = fmtRange(d.votingStart, d.votingEnd);
      } else if (s.id === 'results') {
        s.until = null;
        s.dates = 'после ' + fmtDay(d.votingEnd);
      }
    });
    return stages;
  }

  function computeActiveStageId(stages) {
    stages = stages || (CFG.stages || []);
    var now = Date.now();
    for (var i = 0; i < stages.length; i++) {
      if (!stages[i].until || Date.parse(stages[i].until) >= now) return stages[i].id;
    }
    return stages.length ? stages[stages.length - 1].id : null;
  }

  function renderTimeline(activeId, stages) {
    var host = document.getElementById('timeline');
    stages = stages || (CFG.stages || []);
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

  /* ---------- секция голосования ---------- */

  function updateVoteSection(activeId, state) {
    var hint = document.getElementById('voteHint');
    if (!hint) return;
    var opens = state && state.votingOpensAt ? fmtDay(state.votingOpensAt) : '';
    if (activeId === 'applications') {
      hint.textContent = opens
        ? 'Голосование стартует ' + opens + ' — здесь, на этой странице.'
        : 'Голосование стартует скоро — здесь, на этой странице.';
    } else if (activeId === 'moderation') {
      hint.textContent = opens
        ? 'Жюри заканчивает шортлист — голосование откроется ' + opens + '.'
        : 'Жюри заканчивает шортлист — голосование откроется совсем скоро.';
    } else if (activeId === 'voting') hint.textContent = 'Голосование идёт прямо здесь — отмечай и отправляй.';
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

  function renderCategories(data, state) {
    var host = document.getElementById('nominations');
    if (!host) return;
    var cats = (data && data.categories) || [];
    var opens = state && state.votingOpensAt ? fmtDay(state.votingOpensAt) : '';

    if (data && data.source === 'demo' && cats.length) {
      host.appendChild(el('p', 'demo-note',
        'Демо-номинанты: финальный шортлист объявим после модерации жюри' + (opens ? ' — к ' + opens : '') + '.'));
    }
    if (!cats.length) {
      host.appendChild(el('p', 'demo-note',
        'Шортлист ещё формируется — жюри объявит номинантов перед стартом' + (opens ? ' голосования ' + opens : ' голосования') + '.'));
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
        /* примеры работ из заявки: жюри одобрило ссылки — сообщество видит вклад */
        if (n.links && n.links.length) {
          var box = el('span', 'nominee__links');
          box.appendChild(document.createTextNode('примеры: '));
          n.links.forEach(function (u) {
            var a = document.createElement('a');
            a.href = u;
            a.target = '_blank';
            a.rel = 'noopener';
            a.className = 'nominee__link';
            a.textContent = shortLabel(u);
            box.appendChild(a);
          });
          body.appendChild(box);
        }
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
    /* Мгновенная заглушка по конфигу — до ответа бэкенда, чтобы контент
     * не мигал; после /api/state решение уточняется (жюри могло сдвинуть
     * дату открытия или принудительно включить голосование). */
    var quickHold = !holdingBypassed() && Date.now() < holdingUntilMs(null);
    if (quickHold) showHolding();

    var state = await loadState();

    var mustHold = !holdingBypassed() && Date.now() < holdingUntilMs(state);
    if (mustHold) return;          // заглушка остаётся (уже показана)
    if (quickHold) hideHolding();  // бэкенд открыл раньше, чем ждали

    var stages = stagesFor(state);
    var activeId = (state && state.stage) || computeActiveStageId(stages);

    renderTimeline(activeId, stages);
    updateVoteSection(activeId, state);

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

    if (data) renderCategories(data, state);

    /* данные для бюллетеня (js/ballot.js подхватит после DOMContentLoaded) */
    window.DEG_STATE = state || {};
    window.DEG_CATEGORIES = (data && data.categories) || [];

    if (activeId === 'results' && state) {
      renderResults(await loadResults());
    }
  }

  main();
})();
