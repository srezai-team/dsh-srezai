# dsh-srezai

Плагин веб-поиска и чтения страниц для [DeepSeek Harness](https://github.com/deepseek-ai) (`ctx.web`),
работающий через API [срезAI](https://srezai.ru). Сильное покрытие русскоязычного веба, чистый
Markdown и источники, на которые можно ссылаться. Плагин бесплатный; платите только за вызовы API по
[прайсу срезAI](https://srezai.ru/pricing) — один поиск или чтение стоит один кредит (0,10 ₽).

После установки штатные инструменты агента `web_search` и `web_fetch` начинают ходить в срезAI:

- `web_search` → `POST https://srezai.ru/api/v1/search`
- `web_fetch` → `POST https://srezai.ru/api/v1/read` (чистый Markdown)

Модель не получает новых имён инструментов и не должна знать, что под капотом срезAI. Навыки,
MCP-сервер, CLI и расширенные возможности (извлечение по схеме, поиск картинок, проверка фактов,
готовые ответы, карта сайта, субтитры, скриншоты, браузерные задачи) остаются доступны отдельно и
этим плагином не заменяются.

## Установка

Нужен DeepSeek Harness `0.2.2-alpha.2` … `<0.3.0` и Node.js 24.9+.

```bash
dsh plugin --profile web add dsh-srezai
```

Перезапустите профиль. Плагин зарегистрирует двух провайдеров (`web_search` и `web_fetch`) под
общим id `srezai`, переключит на них веб-слой и отключит встроенный поиск DeepSeek. Удаление
пакета возвращает всё как было:

```bash
dsh plugin --profile web remove dsh-srezai
```

## Ключ

Нужен API-ключ срезAI (`srz_live_…`): [получить в кабинете](https://srezai.ru/). 25 пробных вызовов
доступны без карты.

1. Откройте **Settings → Plugins → dsh-srezai → web-search-srezai → Configure**.
2. Вставьте ключ в поле «API-ключ срезAI» и нажмите «Сохранить ключ». Ключ ляжет в хранилище
   ключей DSH под именем `SREZAI_API_KEY`, а не в этот файл конфигурации.
3. Ключ применяется со следующего вызова; перезапуск не нужен.

Провайдер ищет ключ в таком порядке:

1. литерал `apiKey` в конфиге строки `web-search-srezai` (для headless-развёртываний; не
   коммитьте его в git);
2. запись `SREZAI_API_KEY` в хранилище ключей DSH;
3. переменная `SREZAI_API_KEY` из окружения запуска (если записи в хранилище нет).

Последний пункт означает, что `SREZAI_API_KEY=srz_live_… dsh web` тоже работает, даже когда
хранилище ключей подключено. Если поменять имя ссылки через `apiKeyEnv` в патче профиля, страница
настройки по-прежнему управляет ключом `SREZAI_API_KEY`; для другого имени используйте хранилище
или конфиг.

## Что маршрутизируется

| Инструмент DSH | Вызов срезAI | Что возвращается |
|---|---|---|
| `web_search` | `/api/v1/search` | Список источников: URL, заголовок, сниппет, краткий текст и дата публикации |
| `web_fetch` | `/api/v1/read` | Текст страницы в Markdown; `truncated` выставляется по ответу API |

Плагин не передаёт сгенерированные ответы поисковика как доверенный контент: модель получает
только цитируемые источники. Контент страниц DSH размечает как внешние недоверенные данные.

## Настройки

Строка `web-search-srezai` в `$DSH_HOME/profiles/<profile>/cordis.patch.yml`:

| Поле | По умолчанию | Смысл |
|---|---|---|
| `apiKey` | не задан | Литеральный ключ; лучше использовать хранилище или окружение |
| `apiKeyEnv` | `SREZAI_API_KEY` | Имя ссылки в хранилище ключей и окружении |
| `baseURL` | `https://srezai.ru` | Базовый URL API |
| `timeoutMs` | `60000` | Общий дедлайн одного вызова, включая повторы |
| `searchCount` | `8` | Сколько результатов просить, если инструмент не задал лимит (1–20) |
| `fetchMaxChars` | `20000` | Сколько символов Markdown запрашивать и отдавать (1 000–500 000) |

Пример переопределения (значения из патча профиля применяются после слоёв бандлов):

```yaml
- id: web-search-srezai
  config:
    timeoutMs: 45000
    fetchMaxChars: 30000
```

## Ограничения

- Штатный веб-слой DSH передаёт только `query` и лимит результатов для поиска и один URL для
  чтения. Язык, страна, диапазон дат и глубина поиска в этом режиме не настраиваются; для них
  используйте MCP-инструменты или REST API срезAI.
- `web_fetch` получает текст страницы через `/api/v1/read`. HTTP-статус исходной страницы не
  передаётся: успешное чтение всегда возвращает `200`, а текст страницы с ошибкой (например, 404)
  может прийти как обычное содержимое.
- Плагин не регистрирует собственных инструментов. Для `verify`, `answer_search`, `deep_research`,
  `extract`, карты сайта, обхода разделов, субтитров и скриншотов используйте
  [MCP-сервер срезAI](https://github.com/srezai-team/srezai-mcp-web-search), CLI или REST.
- Это не официальный продукт DeepSeek; плагин сторонний и работает через публичный интерфейс
  `ctx.web`.

## Разработка

```bash
npm install
npm test        # unit-тесты без сети
npm run check   # проверка синтаксиса
npm pack --dry-run
```

Исходники: [github.com/srezai-team/dsh-srezai](https://github.com/srezai-team/dsh-srezai).
Вопросы и проблемы — в issues репозитория. Ключи и баланс — в [кабинете срезAI](https://srezai.ru/).

## English

`dsh-srezai` makes srezai the backend for the standard DeepSeek Harness `web_search` and `web_fetch`
tools. Install it with `dsh plugin --profile web add dsh-srezai`, then save a srezai API key in
**Settings → Plugins → dsh-srezai → Configure** (stored as `SREZAI_API_KEY`) or export
`SREZAI_API_KEY` in the launching environment. The plugin is free; srezai bills each search/read API
call. Requires DSH `>=0.2.2-alpha.2 <0.3.0` and Node.js 24.9+.

## Лицензия

MIT. См. [LICENSE](LICENSE).
