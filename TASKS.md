# VISSA — задачи по приоритетам

Статусы: ✅ сделано · 🔄 в работе · ⏸ отложено (материалы/решение) · 🧱 следующий заход

## Заход 1 (этот) — SEO + полировка
- ✅ Точка отката (тег `restore-point-2026-11-30`) и ветка `audit-improvements`
- ✅ JSON-LD `AutoRepair` + 9 услуг (build.sh), без aggregateRating
- ✅ sitemap.xml + Sitemap в robots.txt
- ✅ Таймаут экрана загрузки (без бесконечного ожидания)
- ✅ Доступность: aria-invalid + текстовые ошибки формы, aria-hidden у canvas
- ✅ Мобильная панель «Позвонить/Записаться»
- ✅ Политика конфиденциальности (ЧЕРНОВИК, LV/RU/EN) + ссылка в согласии
- ✅ Проверка: консоль без ошибок, нет горизонтальной прокрутки 320–1024, смена языка
- ✅ Документы: AUDIT/TASKS/CLAUDE/REQUEST/TEST_REPORT

## Блок на пользователе
- ⏸ Настроить Google Apps Script (apps-script/SETUP.md) → прислать URL веб-приложения.
  После этого: добавить секрет `SITE_ENDPOINT` в GitHub Actions и пересобрать.
- ⏸ Подтвердить публикацию (мёрж `audit-improvements` → `main`).
- ⏸ Прислать материалы из REQUEST.md.

## Следующие заходы
- 🧱 Надёжная отправка заявки: CORS-ответ от Apps Script, проверяемый ответ, ID заявки, таймаут, антидубль
- 🧱 Многостраничность: индексируемые /lv /ru /en, hreflang, страницы услуг (SEO)
- 🧱 Портфолио / Before-After / команда / сертификаты (по материалам)
- 🧱 Цены и гарантии (по согласованию)
- 🧱 GA4 / Search Console / Google Business (по аккаунтам)
- 🧱 Админка / CRM / онлайн-запись / калькулятор (нужен бэкенд)

## Заход 2 (этот) — перф + шрифты + 404
- ✅ Локальные шрифты Exo 2 + Inter (latin/latin-ext/cyrillic), убран внешний Google Fonts (перф + GDPR)
- ✅ `preload` первого кадра (desktop/mobile, media-conditional, fetchpriority=high)
- ✅ `dist/404.html` — брендированная, 3 языка, noindex (GitHub Pages отдаёт на неизвестных путях)
- ✅ `web manifest` (assets/site.webmanifest) + ссылка в head
- ✅ Проверено: шрифты грузятся локально (0 запросов к Google), консоль чистая, 404 рендерится, нет overflow
