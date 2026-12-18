# Котик: дерево трюков — своё приложение

Что внутри:
- `DESIGN.md` — дизайн, ход работ, что осталось;
- `kotik.html` и папка `assets/` — само приложение;
- `build.py` — собирает сайт (PWA) в папку `www/`;
- `worker/` — сервер-посредник (прячет ключ нейросети);
- `.github/workflows/` — автосборка сайта и APK на GitHub;
- `src/config.js` — сюда пишется адрес твоего сервера.

Нужны три бесплатных аккаунта: GitHub, Cloudflare и ключ нейросети (платишь только за запросы, см. шаг 1).

## 1. Ключ нейросети

Выбери одну (можно сменить потом, приложение не трогать):

| Нейросеть | Где взять ключ | PROVIDER | Что вписать в MODEL_COACH / MODEL_VISION |
|---|---|---|---|
| Claude | console.anthropic.com → API Keys, пополни на $5 | `anthropic` | уже вписано: `claude-sonnet-5-5` и `claude-haiku-5-5` |
| ChatGPT | platform.openai.com → API keys | `openai` | любые актуальные модели с поддержкой картинок |
| Gemini | aistudio.google.com → Get API key (есть бесплатный лимит) | `gemini` | например модель семейства `gemini-*-flash` |
| Любая другая | openrouter.ai → Keys | `openrouter` | имя модели с сайта OpenRouter |

Названия моделей у OpenAI, Google и OpenRouter меняются, возьми актуальные со страницы их моделей. Для фото нужна модель, которая умеет читать картинки.

Без ключа приложение тоже работает: не будут доступны только тренер и распознавание фото. Шаги 1–2 можно сделать позже.

## 2. Сервер-посредник (Cloudflare Workers)

1. dash.cloudflare.com → зарегистрируйся → **Workers & Pages** → **Create** → **Create Worker**, имя `kotik-ai`, **Deploy**.
2. **Edit code**: удали всё и вставь содержимое `worker/worker.js`, **Deploy**.
3. **Settings → Variables and Secrets**, добавь:
   - Text: `PROVIDER`, `MODEL_COACH`, `MODEL_VISION`, `ALLOWED_ORIGINS` (значение: `https://lazylacey.github.io,https://localhost`);
   - Secret: `API_KEY` (ключ из шага 1) и `APP_TOKEN` (придумай любой длинный код, это пароль для приложения).
4. Скопируй адрес воркера вида `https://kotik-ai.xxx.workers.dev`.

Защита: без `APP_TOKEN` сервер отвечает отказом, чужие не потратят твой ключ. Необязательно: подключи KV-хранилище с именем `KV` и добавь переменную `DAILY_LIMIT` (например 200), тогда в сутки будет не больше такого числа запросов.

## 3. Сайт на GitHub Pages (для iPhone и Android)

1. github.com → **New repository** `kotik`, публичный.
2. Загрузи все файлы из этой папки (кнопка **Add file → Upload files**, перетащи содержимое, включая скрытую папку `.github`). В `src/config.js` замени адрес на адрес воркера из шага 2.
3. **Settings → Pages → Source: GitHub Actions**. Подожди 1–2 минуты (вкладка Actions).
4. Сайт открывается по адресу `https://lazylacey.github.io/kotik/`.

На iPhone: открой адрес в Safari → «Поделиться» → «На экран Домой». На Android: Chrome → меню → «Установить приложение».

Первый раз во вкладке «Тренер» введи `APP_TOKEN`. Он запомнится на телефоне.

## 4. APK для Android

GitHub → **Actions → Android APK → Run workflow**. Через 5–10 минут внизу страницы запуска появится файл `kotik-apk`. Скачай, распакуй, открой `app-debug.apk` на телефоне и разреши установку из этого источника.

## 5. Перенос прогресса из версии в Claude

В версии внутри Claude: **Дневник → Перенос данных → Скопировать**. В новом приложении: **Дневник → Перенос данных**, вставь текст, **Загрузить**.

Данные хранятся на самом телефоне. Между телефоном и компьютером они не синхронизируются.

## Как обновлять

Изменила `kotik.html` или картинки, загрузила в репозиторий, сайт обновится сам. Для APK снова запусти Android APK.

## Шрифты

Valera Sans — Валерий Исаченков / Valery Isachenkov, https://valerasketch.ru (лицензия: assets/ValeraSans-LICENSE.txt)
