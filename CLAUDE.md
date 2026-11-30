# Правила проекта VISSA (для Claude и будущих сессий)

Сайт автосервиса VISSA (Gaujas iela 9c, Rīga, Čiekurkalns). Одностраничный, 3 языка (LV/RU/EN).

## Архитектура (не ломать)
- `index.html` — **фрагмент**: без `<!doctype>/<html>/<head>/<body>`. Обёртку, мета-теги,
  базовые стили (в т.ч. `[hidden]`, на котором держатся вкладки) и JSON-LD добавляет `build.sh`.
  Так же страница живёт как Claude Artifact (там обёртку даёт рантайм).
- Кадры ролика: `frames/` (desktop, 1440px), `frames-m/` (phone, портрет). Константы `FRAMES`, `VDUR`.
- Весь текст/услуги/переводы — в объекте `I18N` внутри `index.html`.
- Шрифты **локальные** (`assets/fonts/`, Exo 2 + Inter, SIL OFL). Внешний Google Fonts НЕ подключать
  (перф + GDPR). `web manifest` — `assets/site.webmanifest`. `build.sh` генерирует `dist/404.html`.
- Вкладки: `TAB_IDS` (панели, которыми управляет `showTab`) и `NAV_TAB_IDS` (кнопки в навигации).
  `#privacy` — панель без кнопки в меню (открывается из футера и согласия формы).

## Жёсткие правила
- **Никогда не выдумывать**: отзывы, рейтинги, цены, гарантии, сертификаты, услуги, реквизиты.
  Только данные с vissa.lv или проверенные (Google Maps CID 3434933897876587262 → 4.4/80).
- Форма читает ответ сервера (НЕ no-cors): видит подтверждение и номер заявки `VISSA-ГГГГММДД-XXXX`,
  на ошибке сохраняет введённое и показывает запасной вариант. Apps Script деплоить с доступом «Все».
- **Секреты не коммитить.** Адрес Apps Script кладётся в секрет GitHub Actions `SITE_ENDPOINT`
  и подставляется в `var ENDPOINT` при сборке. В репозитории `ENDPOINT` пустой.
- **Email** `damirinator@gmail.com` показывается на странице для людей, но НЕ в Schema.org/URL.
- **Не публиковать на боевой сайт без подтверждения** (мёрж `main` = деплой через Actions).
- Дизайн/анимацию/рабочий функционал не менять без явной просьбы.

## Сборка и публикация
- Локально: `./build.sh && python3 -m http.server --directory dist`
- Минификация CSS/JS в `dist` — автоматически (terser + clean-css через npx; на Actions есть Node).
  Отключить: `MINIFY=0 ./build.sh`. Исходный `index.html` НЕ минифицируется, остаётся читаемым.
- Деплой: push в `main` → GitHub Actions → Pages. `SITE_URL` берётся из Actions.
- Откат: `git reset --hard restore-point-2026-11-30`.

## Данные компании (проверенные)
SIA LAT TEAM, рег. LV45403058328 · Gaujas iela 9c, Rīga, LV-1026 · +371 20 444 844 ·
Пн–Пт 9:00–18:00 · FB/VISSAautoserviss · IG/vissa_autoserviss · vissa.lv
