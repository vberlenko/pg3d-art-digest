# PG3D Art · Weekly Digest

Снимок нагрузки арт-команды из Jira → PNG-дашборд → Slack `#dev_art_leads`.
Расписание: каждый будний день в 18:00 Ереван (14:00 UTC), через GitHub Actions. Меняется одной строкой cron в `.github/workflows/digest.yml`.

```
Jira (JQL counts) ──► snapshot.json ──► digest.html ──► digest.png ──► Slack (картинка + текст)
   src/jira.mjs        src/model.mjs     src/render.mjs   src/png.mjs    src/slack.mjs
   src/collect.mjs
```

## Что нужно один раз

### 1. Jira API token
Создать на <https://id.atlassian.com/manage-profile/security/api-tokens> под аккаунтом, который видит проекты PROD и CON.
Секреты: `JIRA_EMAIL` (почта аккаунта), `JIRA_API_TOKEN`.

### 2. Slack-приложение
1. <https://api.slack.com/apps> → Create New App → From scratch, workspace Cubic Games.
2. OAuth & Permissions → Bot Token Scopes: `files:write`, `chat:write`.
3. Install to Workspace → скопировать `xoxb-…` в секрет `SLACK_BOT_TOKEN`.
4. В канале `#dev_art_leads` выполнить `/invite @<имя бота>` — без этого `completeUploadExternal` вернёт `not_in_channel`.

### 3. GitHub
Положить репозиторий, в Settings → Secrets and variables → Actions добавить три секрета из п.1–2.
Workflow `.github/workflows/digest.yml` уже содержит cron `0 14 * * 1-5` и ручной запуск (Run workflow → галка `dry_run`, чтобы только отрендерить без поста).

## Локальный запуск

```bash
npm install
npx playwright install --with-deps chromium
```

Без Jira и без Slack, на сохранённых цифрах (`sample/counts.json`, снимок 17.09.2026):
```bash
node src/digest.mjs --sample --dry-run
```
Результат в `out/`: `digest.png`, `digest.html`, `snapshot.json`, `slack.txt`.

Боевой прогон, но без поста в Slack (секреты передаются по имени, значения в чат/argv не попадают):
```bash
run-with-secrets --names=JIRA_EMAIL,JIRA_API_TOKEN -- node src/digest.mjs --dry-run
```

Полный прогон:
```bash
run-with-secrets --names=JIRA_EMAIL,JIRA_API_TOKEN,SLACK_BOT_TOKEN -- node src/digest.mjs
```

Флаги: `--dry-run` (не постить), `--sample` (не ходить в Jira), `--no-png` (без Playwright, только текст).
Переменная `SLACK_CHANNEL_ID` переопределяет канал из конфига — удобно для тестового канала.

## Предпросмотр вёрстки без Node
Любой статический сервер из корня проекта, затем открыть `/preview/` — страница собирает дашборд из `sample/counts.json` прямо в браузере.

## Конфиг (`config.json`)

- `sections[].rows[]` — строки отчёта. У строки-человека есть `jql`; у агрегата — `aggregateOf: [ids]`; `{ "divider": true }` — пунктирная линия.
- `thresholds.watch / overload` — с какого числа задач строка жёлтая / красная. Есть глобальные `defaults`, у строки можно переопределить. `0` задач всегда серый («нет задач»).
- `scale` — сколько задач = 100% ширины полоски (только визуал).
- `staleJql` с плейсхолдером `{staleDays}` — сейчас только у 2D; `staleDays` глобальный (60).
- `defaults.inProgressStatusByProject` — ID статуса «В работе» по проекту. У каждой строки считается второе число «M в работе», в полоске это насыщенная часть. Проект берётся из JQL строки; переопределить для строки можно полем `inProgressStatus`.
- `breakdown` — дополнительные счётчики в правой колонке, если понадобятся (сейчас не используется).
- `componentBreakdown: true` — вытащить задачи и сгруппировать по компонентам (у очереди art).
- Лиды (3D Lead, Concept Art Lead) в отчёт не входят: их строк, блока capacity и флага «лид перегружен» нет. Рендер блока capacity в коде остался — вернуть его можно секцией `capacity` в конфиге и флагом `"capacity": true` у страницы.
- `pages` — на сколько картинок резать отчёт и что на какой показывать (`sections` по id, флаги `hero`, `capacity`, `footnote`). Все картинки уходят одним сообщением в Slack. Убрать `pages` — будет одна длинная картинка. Сноска «Что здесь реальное» по умолчанию выключена, включается `"footnote": true` у страницы.

Флаги под секциями и блок «ОБРАТИТЬ ВНИМАНИЕ» в Slack генерируются автоматически. Пороги в `defaults.risks`:

| Правило | Условие | Ключ |
|---|---|---|
| Превышен порог | open ≥ overload строки | `thresholds.overload` |
| Залежавшийся беклог | есть задачи старше staleDays (только где задан `staleJql`) | `staleDays` |
| Очередь стоит | open ≥ N и 0 в работе | `idleQueueMin` (3) |
| Очередь копится | open ≥ watch и доля в работе < X | `lowProgressShare` (0.1) |
| Слишком много параллельно | в работе > N | `wipMax` (4) |
| Следующих задач нет | у Senior 3D вся очередь в работе и она ≤ N | `dryMaxOpen` (2) |
| Очередь art | нераспределённых ≥ watch строки | `thresholds.watch` строки art-queue |
| Ноль задач | open = 0 | — |

## Грабли, которые уже собраны

- Статусы «К выполнению»/«В работе» — project-specific ID. PROD: `10088`, `10181`. CON: `10028`, `10029`, `10250` («Отзыв»). Не переносить между проектами.
- Concept живёт в проекте `CON`, а не `PROD`.
- У Соколовой 0 задач — реальная цифра, не ошибка запроса.
- 2D — Darya Finist. На 13.10.2026: 34 открытые задачи, 2 из них старше 60 дней (самая старая создана 23.07.2026).
- `files.upload` в Slack deprecated — используется `files.getUploadURLExternal` → POST байтов → `files.completeUploadExternal`. Если картинки не загрузились, скрипт постит ту же подпись плюс строку о сбое, чтобы дайджест не пропал молча.
- Счётчики берутся через `POST /rest/api/3/search/approximate-count` (старый `/search` с `total` отключён в Jira Cloud). На выборках в десятки задач он точный.

## Что ещё не сделано

- Не проверено на живых Jira/Slack токенах из этого окружения (здесь нет Node) — первый запуск делать через `workflow_dispatch` с `dry_run`, посмотреть артефакт `out/`, потом без галки.
- Дельта к прошлому снимку («+5 за неделю») — не считается; история в артефактах Actions (30 дней), можно добавить позже.

## Утренняя Jira-сводка (#art_didgest)

`src/morning.mjs` по будням в 10:00 (Ереван) собирает из Jira, что сдвинулось в задачах Валерии с прошлого рабочего дня (в понедельник — за выходные): упоминания в комментариях, смены статуса, новые назначения и задачи «в работе» без движения 7+ дней. Пишет текстом в `config.morning.channelId`. Расписание — `.github/workflows/morning.yml`, секреты те же, что у вечернего отчёта. Проверка без отправки: `node src/morning.mjs --dry-run`.
