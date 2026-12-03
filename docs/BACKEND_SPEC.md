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

```
Браузер ──> GitHub Pages (этот репозиторий)  https://2026.degradach.ru
   │
   └── GET /api/state, /api/categories, /api/results  (только чтение)
       POST /api/vote  (принимает не сайт, а страница/бот голосования)

Бэкенд ── любой стек, домен вида https://api.2026.degradach.ru
```

Сайт и бэкенд общаются только по HTTP + JSON. CORS обязателен (см. п. 7).

Рекомендуемый стек — любой знакомый команде: Node.js (Fastify/Express), Python
(FastAPI), Go; БД — PostgreSQL или SQLite (для такого масштаба SQLite хватит с запасом).

## 2. Стадии премии

| id             | Название        | Окно                          | Что делает бэкенд |
|----------------|-----------------|-------------------------------|-------------------|
| `applications` | Приём заявок    | запуск — 09.12.2026 23:59 МСК | принимает заявки, `/api/categories` отдаёт демо/пустой список |
| `moderation`   | Модерация жюри  | 09.12 — 10.12.2026            | жюри фиксирует шортлист, `/api/categories` отдаёт финальный список |
| `voting`       | Голосование     | 10.12 — 31.12.2026 23:59 МСК  | принимает голоса, отдаёт `voteUrl` |
| `results`      | Итоги           | с 01.01.2027 (после подведения) | отдаёт `/api/results` |

Текущая стадия хранится на бэкенде (таблица `state` или переменная окружения
+ ручное переключение администратором). `/api/state` — единственный источник истины
для сайта: он перекрывает локальный календарь из `js/config.js`.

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
  "votingOpensAt": "2026-12-10T20:00:00+03:00",
  "votingClosesAt": "2026-12-31T23:59:59+03:00",
  "voteUrl": "https://t.me/degradach_vote_bot",
  "resultsAvailable": false
}
```

- `stage` — один из `applications | moderation | voting | results`;
- `voteUrl` — ссылка на голосование (`null`, пока не началось);
- `resultsAvailable` — `true`, когда `/api/results` готов отдать итоги.

Ответ всегда `200` (можно кешировать 30–60 секунд).

### 4.2. GET /api/categories

Отдаёт шортлист (формат из п. 3). До окончания модерации можно отдавать
`"source": "demo"` или пустой массив `categories` — сайт покажет заглушку.

### 4.3. POST /api/vote

Принимает бюллетень. **Важно: этот вызов делает не статический сайт, а страница
или бот голосования** (см. п. 5) — сайт максимум даёт на него ссылку.

```
POST /api/vote
Content-Type: application/json
Authorization: Bearer <подписанные данные избирателя, см. п. 5>

{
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

Сообщество живёт в Telegram, поэтому базовый вариант идентификации избирателя —
**Telegram**. Два рабочих сценария:

**Вариант A (проще, рекомендуется).** Голосование целиком в Telegram-боте:
бот сам знает `telegram_id`, пишет голоса в БД (или в тот же бэкенд по внутреннему
токену). Сайт просто получает `voteUrl` из `/api/state` и ведёт на бота.
Тогда `POST /api/vote` публично не открывается вовсе.

**Вариант B.** Голосование — веб-страница бэкенда, открытая как Telegram WebApp
или Mini App. Данные пользователя приходят в `initData`, сервер валидирует подпись:

```
secret_key   = HMAC_SHA256(key="WebAppData", msg=BOT_TOKEN)
expected_hash = HMAC_SHA256(key=secret_key, msg=data_check_string)
```

где `data_check_string` — все поля `initData` кроме `hash`, отсортированные по ключу,
склеенные через `\n`. Совпал хэш — достаём `user.id` (= `telegram_id` избирателя).

Правила независимо от варианта:

- **один голос на категорию на одного `telegram_id`** (UNIQUE-ограничение в БД);
- по желанию можно ограничить «вес» голоса членством в чатах сообщества
  (бот проверяет `getChatMember` по основным чатам);
- rate limit на POST (например, 10 запросов/минуту на IP и на пользователя);
- все действия (приём голоса, смена стадий, модерация) писать в `audit_log`;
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

- [ ] Развернуть бэкенд на `api.2026.degradach.ru` (или другом домене), настроить HTTPS.
- [ ] Настроить CORS для `https://2026.degradach.ru`.
- [ ] Залить в БД финальный шортлист (после модерации), проверить, что
      `GET /api/categories` отдаёт валидный JSON (формат п. 3).
- [ ] Реализовать `GET /api/state` с корректной `stage`.
- [ ] Открыть голосование (вариант A: бот; вариант B: WebApp-страница + `POST /api/vote`).
- [ ] В `js/config.js` проекта сайта поставить:
      `dataSource: 'api'`, `apiBaseUrl: 'https://api.2026.degradach.ru'`.
- [ ] Проверить в браузере: сайт тянет категории с API, календарь слушается `/api/state`,
      ссылка на голосование появляется.
- [ ] 01.01.2027+: подвести итоги, включить `GET /api/results`,
      переключить `stage` в `results` — сайт сам отрисует победителей в секции «Итоги».
