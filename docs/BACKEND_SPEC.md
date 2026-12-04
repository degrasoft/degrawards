# Спецификация бэкенда — премия «Деградач · 2026»

Фронтенд полностью статический (GitHub Pages) и **не хранит и не принимает ничего**.
Всё, что связано с заполнением и учётом, живёт на бэкенде:

- приём заявок на номинирование;
- модерация заявок жюри (модераторами);
- голосование и хранение голосов;
- подсчёт и публикация итогов.

Фронтенд уже умеет все описанные ниже вызовы — переключение делается
в `js/config.js` (`dataSource: 'api'`, `apiBaseUrl`), больше код сайта менять не нужно.

---

## 1. Архитектура

**Сайт [2026.degradach.ru](https://2026.degradach.ru) — единственная публичная
точка входа для сообщества.** Адрес бэкенда знают только члены жюри (панель
администрирования); для всех остальных бэкенд «за кадром».

```
Браузер ──> GitHub Pages (этот репозиторий)  https://2026.degradach.ru
   │
   ├── GET  /api/state, /api/categories, /api/results   (чтение)
   ├── POST /api/applications                            (заявки, опционально)
   └── POST /api/vote  ← бюллетень отправляет САМ сайт
                          (вход — Telegram Login Widget на этой же странице)

Бэкенд ── degrabackend (VinylRUS/degrabackend), деплой Bothost,
          домен вида https://degrabn.bothost.tech — жюри-only
```

Сайт и бэкенд общаются только по HTTP + JSON. CORS обязателен (см. п. 7).
Голосование проходит на странице сайта в секции «Голосование»: жюри включает
стадию `voting` на бэкенде → сайт показывает бюллетень → избиратель входит
через Telegram Login Widget → подписанный бюллетень уходит на `POST /api/vote`.

## 2. Стадии премии

| id             | Название        | Окно                          | Что делает бэкенд |
|----------------|-----------------|-------------------------------|-------------------|
| `applications` | Приём заявок    | запуск — 18.12.2026 23:59 МСК | принимает заявки, `/api/categories` отдаёт демо/пустой список |
| `moderation`   | Модерация жюри  | 18.12 — 20.12.2026            | жюри фиксирует шортлист, `/api/categories` отдаёт финальный список |
| `voting`       | Голосование     | 20.12 — 31.12.2026 23:59 МСК  | принимает голоса через `POST /api/vote` |
| `results`      | Итоги           | с 01.01.2027 (после подведения) | отдаёт `/api/results` |

Текущая стадия хранится на бэкенде (таблица `state` или переменная окружения
+ ручное переключение администратором). Окна стадий тоже задаёт жюри в
служебной панели — актуальные границы приходят в `GET /api/state → dates`,
и сайт следует им (календарь и заглушка «Скоро что-то будет…» обновляются
автоматически). `/api/state` — единственный источник истины для сайта: он
перекрывает локальный календарь из `js/config.js`.

## 3. Формат данных

`GET /api/categories` отдаёт JSON, идентичный по структуре `data/nominees.json`:

```json
{
  "year": 2026,
  "updated": "2026-12-10T20:00:00+03:00",
  "source": "jury",
  "categories": [
    {
      "id": "streamer",
      "title": "Стример года",
      "note": "Тот, чьи стримы не дают выйти из чата.",
      "nominees": [
        { "id": "streamer-1", "name": "kiberded", "note": "марафон 40 часов без сна" }
      ]
    }
  ]
}
```

Правила полей:

| Поле                | Тип    | Обяз. | Описание |
|---------------------|--------|-------|----------|
| `year`              | number | да    | год премии |
| `updated`           | string | нет   | ISO 8601, когда обновлён шортлист |
| `source`            | string | нет   | `"demo"` включает на сайте плашку «демо-номинанты»; `"jury"` — обычный режим |
| `categories[].id`   | string | да    | slug, `[a-z0-9-]+`, стабильный в течение сезона |
| `categories[].title`| string | да    | название номинации (его «ставит штамп») |
| `categories[].note` | string | нет   | подпись под названием |
| `nominees[].id`     | string | да    | slug, уникален внутри категории |
| `nominees[].name`   | string | да    | имя/название (его «печатает машинка») |
| `nominees[].note`   | string | нет   | короткое пояснение |

## 4. Эндпоинты

### 4.1. GET /api/state

Текущее состояние премии. Сайт вызывает его первым.

```json
{
  "stage": "voting",
  "votingOpensAt": "2026-12-20T20:00:00+03:00",
  "votingClosesAt": "2026-12-31T23:59:00+03:00",
  "dates": {
    "applicationsEnd": "2026-12-18T23:59:59+03:00",
    "moderationEnd": "2026-12-20T19:59:59+03:00",
    "votingStart": "2026-12-20T20:00:00+03:00",
    "votingEnd": "2026-12-31T23:59:00+03:00"
  },
  "telegramBot": "degradach_vote_bot",
  "resultsAvailable": false
}
```

- `stage` — один из `applications | moderation | voting | results`;
- `votingOpensAt` — момент открытия голосования: до него на сайте стоит
  заглушка «Скоро что-то будет…», в момент `voting` она снимается;
- `dates` — полное расписание стадий (границы задаёт жюри в панели): сайт
  рисует по нему календарь, не трогая `js/config.js`;
- `telegramBot` — username бота для Telegram Login Widget (при `stage: voting`
  сайт подставляет его в кнопку входа; `null` — вход недоступен);
- `resultsAvailable` — `true`, когда `/api/results` готов отдать итоги.

Ответ всегда `200` (можно кешировать 30–60 секунд).

### 4.2. GET /api/categories

Отдаёт шортлист (формат из п. 3). До окончания модерации можно отдавать
`"source": "demo"` или пустой массив `categories` — сайт покажет заглушку.

### 4.3. POST /api/vote

Принимает бюллетень. **Этот вызов делает сам сайт** (страница
2026.degradach.ru, секция «Голосование»): избиратель входит через
Telegram Login Widget, поля виджета уходят в теле запроса.

```
POST /api/vote
Content-Type: application/json
Authorization: Bearer widget

{
  "telegram": {
    "id": 100500,
    "first_name": "Иван",
    "auth_date": 1765094400,
    "hash": "<HMAC-SHA256 подписи виджета>"
  },
  "votes": [
    { "categoryId": "streamer", "nomineeId": "streamer-2" },
    { "categoryId": "meme",     "nomineeId": "meme-3" }
  ]
}
```

Коды ответов:

| Код | Значение |
|-----|----------|
| 201 | `{ "ok": true, "received": 2 }` — голоса приняты |
| 400 | невалидный бюллетень: неизвестные id, дубли категорий, пропуск обязательной категории |
| 403 | голосование не идёт (`stage != voting`) |
| 409 | этот избиратель уже голосовал |
| 429 | слишком частые запросы (rate limit) |

Сервер обязан валидировать `categoryId`/`nomineeId` по своей БД — клиенту не верим.

### 4.4. GET /api/results

Итоги. До подведения — `404` (или `204`); сайт в этом случае показывает заглушку.

```json
{
  "year": 2026,
  "publishedAt": "2027-01-02T12:00:00+03:00",
  "categories": [
    {
      "id": "streamer",
      "title": "Стример года",
      "winner":     { "id": "streamer-2", "name": "Zloy_Bobr", "votes": 1234 },
      "runnersUp":  [ { "id": "streamer-1", "name": "kiberded", "votes": 987 } ]
    }
  ]
}
```

Минимум, который использует сайт: `categories[].title` и `categories[].winner.name`.
`runnersUp` и `votes` — опционально, для будущих расширений (сайт пока не рисует).

### 4.5. POST /api/applications (необязательный)

Приём заявок на номинирование, если они пойдут не через Telegram-бота, а отдельной
формой (которую делает бэкенд, не этот сайт):

```json
{ "categoryId": "streamer", "name": "nick_номинанта", "link": "https://...", "comment": "почему достоин" }
```

Жюри-интерфейс (список заявок, одобрить/отклонить) — целиком на стороне бэкенда,
публичного контракта не требует.

### 4.6. GET /health

`200 { "ok": true }` — для мониторинга.

## 5. Авторизация и антифрод

Сообщество живёт в Telegram, поэтому идентификация избирателя — **Telegram**.
Основной путь (реализован): **Telegram Login Widget на странице сайта**.
Бэкенду в `POST /api/vote` приходят поля виджета; сервер проверяет подпись:

```
secret_key    = SHA256(BOT_TOKEN)
expected_hash = HMAC_SHA256(key=secret_key, msg=data_check_string)
```

где `data_check_string` — все поля виджета (`id`, `first_name`, `last_name`,
`username`, `photo_url`, `auth_date`) кроме `hash`, отсортированные по ключу,
склеенные через `\n`. Совпал хэш и `auth_date` свежий — достаём `id`
(= `telegram_id` избирателя). Сравнение хэшей — constant-time.

Имя бота для виджета сайт берёт из `/api/state → telegramBot` (бэкенд узнаёт
его сам через `getMe`). Домен сайта должен быть разрешён боту в BotFather
(`/setdomain` → `2026.degradach.ru`).

Запасной путь (если жюри захочет вести приём голосов ботом): бот передаёт
`X-Internal-Token` + `voterId` в теле — тогда `POST /api/vote` вызывается
не сайтом, а ботом.

Правила независимо от варианта:

- **один бюллетень на `telegram_id`** (повторный — `409`);
- в бюллетене обязательны все категории, где есть номинанты;
- rate limit на POST (30 голосований/мин на IP, 5 заявок/мин);
- все действия (приём голоса, смена стадий, модерация) пишутся в `audit_log`;
- голоса анонимны для публики: наружу отдаём только агрегаты.

## 6. Правила подсчёта

- В каждой категории — один голос от одного избирателя.
- Побеждает номинант с простым большинством.
- При равенстве голосов в топе — переголосование по спорным категориям
  (окно и формат выбирает жюри, это организационное решение).
- Подсчёт — только после закрытия голосования 31.12.2026 23:59 МСК.

## 7. CORS

Разрешённые источники (точный список, без `*`, если ходим с куками/токенами):

```
Access-Control-Allow-Origin:  https://2026.degradach.ru
Access-Control-Allow-Methods:  GET, POST, OPTIONS
Access-Control-Allow-Headers:  Content-Type, Authorization
```

Ответы на `OPTIONS` (preflight) обязательны. На время отладки можно добавить
`http://localhost:8000`.

## 8. Ориентировочная схема БД (SQLite/PostgreSQL)

```sql
CREATE TABLE categories (
  id       TEXT PRIMARY KEY,        -- 'streamer'
  title    TEXT NOT NULL,
  note     TEXT,
  position INTEGER NOT NULL         -- порядок вывода
);

CREATE TABLE nominees (
  id          TEXT PRIMARY KEY,     -- 'streamer-2'
  category_id TEXT NOT NULL REFERENCES categories(id),
  name        TEXT NOT NULL,
  note        TEXT,
  position    INTEGER NOT NULL
);

CREATE TABLE applications (          -- заявки (до модерации)
  id          INTEGER PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id),
  name        TEXT NOT NULL,
  link        TEXT,
  comment     TEXT,
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE voters (
  telegram_id  BIGINT PRIMARY KEY,
  first_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE votes (
  id         INTEGER PRIMARY KEY,   -- или BIGSERIAL
  voter_id   BIGINT NOT NULL REFERENCES voters(telegram_id),
  category_id TEXT NOT NULL REFERENCES categories(id),
  nominee_id TEXT NOT NULL REFERENCES nominees(id),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (voter_id, category_id)    -- один голос на категорию
);

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY,
  actor      TEXT NOT NULL,         -- 'system' | telegram_id | 'jury:username'
  action     TEXT NOT NULL,         -- 'vote_accepted' | 'stage_changed' | ...
  payload    TEXT,                  -- JSON
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

## 9. Чеклист подключения бэкенда

- [x] Развернуть бэкенд (Bothost, домен https://degrabn.bothost.tech — для жюри).
- [x] Настроить CORS для `https://2026.degradach.ru`.
- [x] `GET /api/state` со `stage` и `telegramBot`; `GET /api/categories` (формат п. 3).
- [x] `POST /api/vote` с проверкой подписи Login Widget (см. п. 5).
- [x] В `js/config.js` сайта: `dataSource: 'api'`,
      `apiBaseUrl: 'https://degrabn.bothost.tech'`.
- [x] Сайт: бюллетень в секции «Голосование» (js/ballot.js), вход Telegram
      Login Widget, статусы (принято / уже голосовал / закрыто).
- [ ] В BotFather разрешить домен сайта боту (`/setdomain` → `2026.degradach.ru`).
- [ ] Жюри: после модерации переключить стадию в `voting` — бюллетень откроется.
- [ ] 01.01.2027+: подвести итоги, включить `GET /api/results`,
      переключить `stage` в `results` — сайт сам отрисует победителей.
