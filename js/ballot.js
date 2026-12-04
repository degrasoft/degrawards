/*
 * «Деградач» — бюллетень голосования, 2026.
 * Живёт на странице сайта (см. docs/BACKEND_SPEC.md): вход через
 * Telegram Login Widget, отметки по категориям, отправка на бэкенд.
 * Подключается после js/app.js и получает от него window.DEG_STATE.
 */
(function () {
  'use strict';

  var CFG = window.DEG || {};

  var ballot = {};          // categoryId -> nomineeId
  var telegramUser = null; // данные Login Widget (с hash)

  function state() { return window.DEG_STATE || {}; }
  function categories() { return window.DEG_CATEGORIES || []; }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function apiBase() {
    var m = /[?&]api=([^&]+)/.exec(window.location.search);
    return decodeURIComponent(m ? m[1] : String(CFG.apiBaseUrl || '')).replace(/\/+$/, '');
  }

  /* ---------- запуск ---------- */

  function init() {
    var STATE = state();
    if (STATE.stage !== 'voting') return;
    var box = document.getElementById('ballot');
    if (!box) return;

    box.removeAttribute('hidden');
    var login = document.getElementById('ballotLogin');
    if (login && STATE.telegramBot) {
      /* Скрипт виджета вставляем целиком СЮДА, когда имя бота уже известно
       * из /api/state: telegram-widget.js читает data-атрибуты только в
       * момент запуска, поэтому вставлять его раньше (в index.html) нельзя —
       * имя бота подставилось бы после исполнения и виджет бы не отрисовался. */
      var s = document.createElement('script');
      s.src = 'https://telegram.org/js/telegram-widget.js';
      s.async = true;
      s.setAttribute('data-telegram-login', STATE.telegramBot);
      s.setAttribute('data-size', 'large');
      s.setAttribute('data-userpics', 'false');
      s.setAttribute('data-radius', '2');
      s.setAttribute('data-request-access', 'write');
      s.setAttribute('data-onauth', 'onTelegramLogin(user)');
      login.appendChild(s);
      login.removeAttribute('hidden');
    } else if (login) {
      login.appendChild(el('p', 'ballot__nobot',
        'Вход через Telegram временно недоступен — попробуй позже.'));
    }
    renderControls();
  }

  /* ---------- контролы ---------- */

  function renderControls() {
    var host = document.getElementById('ballotControls');
    if (!host) return;
    host.innerHTML = '';

    var cats = categories().filter(function (c) { return c.nominees && c.nominees.length; });
    cats.forEach(function (cat) {
      var fieldset = el('fieldset', 'ballot__cat');
      fieldset.appendChild(el('legend', 'ballot__cat-title', cat.title || ''));

      cat.nominees.forEach(function (n) {
        var label = el('label', 'ballot__opt');
        var input = document.createElement('input');
        input.type = 'radio';
        input.name = 'cat-' + cat.id;
        input.value = n.id;
        input.addEventListener('change', function () {
          ballot[cat.id] = n.id;
          updateSummary();
        });
        label.appendChild(input);
        label.appendChild(el('span', 'ballot__opt-num', ''));
        label.appendChild(el('span', 'ballot__opt-name', n.name || ''));
        if (n.note) label.appendChild(el('span', 'ballot__opt-note', n.note || ''));
        fieldset.appendChild(label);
      });
      host.appendChild(fieldset);
    });

    var form = document.getElementById('ballotForm');
    if (form) form.addEventListener('submit', onSubmit);
  }

  function updateSummary() {
    var cats = categories().filter(function (c) { return c.nominees && c.nominees.length; });
    var picked = cats.filter(function (c) { return ballot[c.id]; }).length;
    var s = document.getElementById('ballotSummary');
    if (s) s.textContent = picked + ' из ' + cats.length + ' категорий отмечено';
  }

  /* ---------- вход через Telegram ---------- */

  window.onTelegramLogin = function (user) {
    telegramUser = user;
    var login = document.getElementById('ballotLogin');
    if (login) login.setAttribute('hidden', '');
    var form = document.getElementById('ballotForm');
    if (form) form.removeAttribute('hidden');
    var box = document.getElementById('ballotUser');
    if (box) {
      box.textContent = '';
      box.appendChild(el('span', 'ballot__user-name',
        (user.first_name || '') + (user.username ? ' · @' + user.username : '')));
      box.appendChild(el('span', 'ballot__user-out', 'не я?')).onclick = resetLogin;
    }
  };

  function resetLogin() {
    telegramUser = null;
    var form = document.getElementById('ballotForm');
    if (form) form.setAttribute('hidden', '');
    var login = document.getElementById('ballotLogin');
    if (login) login.removeAttribute('hidden');
  }

  /* ---------- отправка ---------- */

  function onSubmit(ev) {
    ev.preventDefault();
    var status = document.getElementById('ballotStatus');
    var cats = categories().filter(function (c) { return c.nominees && c.nominees.length; });

    if (!telegramUser) {
      setStatus('Сначала войди через Telegram — кнопка выше.', 'is-error');
      return;
    }
    if (cats.some(function (c) { return !ballot[c.id]; })) {
      setStatus('Отметь по одному номинанту в каждой категории.', 'is-error');
      return;
    }

    var votes = cats.map(function (c) {
      return { categoryId: c.id, nomineeId: ballot[c.id] };
    });

    var btn = document.getElementById('ballotSubmit');
    if (btn) btn.disabled = true;
    setStatus('Опускаем бюллетень в урну…', '');

    fetch(apiBase() + '/api/vote', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer widget'
      },
      body: JSON.stringify({ telegram: telegramUser, votes: votes })
    }).then(function (r) {
      return r.json().then(function (data) { return { ok: r.ok, status: r.status, data: data }; });
    }).then(function (out) {
      var msg, cls;
      switch (out.status) {
        case 201: msg = 'Бюллетень принят. Спасибо, что голосовал(а)!'; cls = 'is-ok'; break;
        case 409: msg = 'Ты уже голосовал(а) — один человек, один голос.'; cls = 'is-ok'; break;
        case 403: msg = 'Голосование ещё не идёт или уже закончилось.'; cls = 'is-error'; break;
        case 401: msg = 'Вход через Telegram не прошёл — войди заново.'; cls = 'is-error'; break;
        case 400: msg = 'Бюллетень заполнен не полностью. ' + (out.data && out.data.error || ''); cls = 'is-error'; break;
        default:  msg = 'Не получилось: ' + ((out.data && out.data.error) || 'HTTP ' + out.status); cls = 'is-error';
      }
      setStatus(msg, cls);
      if (out.status === 201 || out.status === 409) {
        var form = document.getElementById('ballotForm');
        if (form) form.setAttribute('hidden', '');
        window.location.hash = '#vote';
      }
    }).catch(function () {
      setStatus('Сеть подвела — попробуй ещё раз.', 'is-error');
    }).finally(function () {
      if (btn) btn.disabled = false;
    });
  }

  function setStatus(text, cls) {
    var s = document.getElementById('ballotStatus');
    if (!s) return;
    s.textContent = text;
    s.className = 'ballot__status ' + (cls || '');
  }

  /* app.js выполняется до ballot.js и кладёт данные в window.DEG_STATE /
   * DEG_CATEGORIES асинхронно; ждём их перед init(). */
  var started = false;
  function tryInit() {
    if (started) return;
    if (window.DEG_STATE === undefined) {
      // app.js ещё грузит /api/state — подождём
      setTimeout(tryInit, 100);
      return;
    }
    started = true;
    init();
  }
  tryInit();
})();
