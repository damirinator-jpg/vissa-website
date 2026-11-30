#!/usr/bin/env bash
#
# Собирает готовый к публикации сайт в dist/.
#
# index.html в корне — это фрагмент: без <!doctype>, <html>, <head> и <body>.
# Так его требует Claude Artifacts, который оборачивает страницу сам. Для
# обычного хостинга обёртку нужно добавить, этим и занимается скрипт.
#
# Переменные окружения (обе необязательные):
#   SITE_URL       — полный адрес сайта, попадёт в canonical и og:url
#   SITE_ENDPOINT  — адрес Apps Script, куда форма шлёт заявки
#
set -euo pipefail
cd "$(dirname "$0")"

SITE_URL="${SITE_URL:-}"
SITE_ENDPOINT="${SITE_ENDPOINT:-}"

rm -rf dist
mkdir -p dist

DESC_LV="Uzticams autoserviss Rīgā, Čiekurkalnā. Tehniskā apkope, dzinēja, ritošās daļas un bremžu remonts, virsbūves remontdarbi, kondicionieri, detailings un apdrošināšanas remonts."

{
  cat <<HEAD
<!doctype html>
<html lang="lv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="${DESC_LV}">
<meta name="theme-color" content="#08080A">
<meta property="og:type" content="website">
<meta property="og:site_name" content="VISSA Autoserviss">
<meta property="og:title" content="VISSA Autoserviss">
<meta property="og:description" content="${DESC_LV}">
<meta property="og:image" content="assets/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" href="assets/favicon.png">
<link rel="apple-touch-icon" href="assets/favicon.png">
<link rel="manifest" href="assets/site.webmanifest">
<link rel="preload" as="image" href="frames/f0001.webp" media="(min-width:760px)" fetchpriority="high">
<link rel="preload" as="image" href="frames-m/f0001.webp" media="(max-width:759px)" fetchpriority="high">
HEAD

  # Те же базовые стили, что Claude Artifacts подставляет сам. Страница на них
  # опирается — особенно на [hidden], которым переключаются вкладки.
  cat <<'RESET'
<style>
:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
body{margin:0;font:14px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
img{max-width:100%}
[hidden]{display:none!important}
</style>
</head>
<body>
RESET

  cat index.html
  printf '\n</body>\n</html>\n'
} > dist/index.html

# Подстановки, которых нет в исходнике: адрес сайта и адрес приёма заявок.
SITE_URL="$SITE_URL" SITE_ENDPOINT="$SITE_ENDPOINT" DESC_LV="$DESC_LV" python3 - <<'PY'
import os, re, pathlib
DESC_LV_PY = os.environ.get("DESC_LV", "").strip()

page = pathlib.Path("dist/index.html")
html = page.read_text(encoding="utf-8")

site = os.environ.get("SITE_URL", "").strip()
if site:
    tags = ('<link rel="canonical" href="%s">\n'
            '<meta property="og:url" content="%s">\n'
            '<meta property="og:image" content="%sassets/og.jpg">\n'
            % (site, site, site if site.endswith("/") else site + "/"))
    html = html.replace("</head>", tags + "</head>", 1)
    # абсолютный og:image вытесняет относительный
    html = html.replace('<meta property="og:image" content="assets/og.jpg">\n', "", 1)

endpoint = os.environ.get("SITE_ENDPOINT", "").strip()
if endpoint:
    if not endpoint.startswith("https://"):
        raise SystemExit("SITE_ENDPOINT должен начинаться с https://")
    html, n = re.subn(r'var ENDPOINT = "[^"]*";',
                      'var ENDPOINT = "%s";' % endpoint, html, count=1)
    if n != 1:
        raise SystemExit("не нашёл строку var ENDPOINT в index.html")
    print("endpoint: подставлен")

# --- Структурированные данные Schema.org (только подтверждённые факты с vissa.lv) ---
# Без aggregateRating: политика Google против самостоятельной разметки рейтинга.
import json
base = (site + "/") if (site and not site.endswith("/")) else site  # с завершающим /
def _abs(p): return (base + p) if base else p
services = ["Tehniskā apkope", "Dzinēja remonts", "Ritošās daļas remonts",
           "Bremžu sistēmas remonts", "Virsbūves remontdarbi",
           "Kondicionēšanas sistēmas remonts", "Virsbūves pulēšana",
           "Salona ķīmiskā tīrīšana", "Apdrošināšanas remonts"]
business = {
  "@context": "https://schema.org",
  "@type": "AutoRepair",
  "@id": (base + "#business") if base else "#business",
  "name": "VISSA Autoserviss",
  "legalName": "SIA LAT TEAM",
  "vatID": "LV45403058328",
  "description": DESC_LV_PY,
  "telephone": "+37120444844",
  "address": {"@type": "PostalAddress", "streetAddress": "Gaujas iela 9c",
              "addressLocality": "Rīga", "postalCode": "LV-1026", "addressCountry": "LV"},
  "areaServed": {"@type": "City", "name": "Rīga"},
  "openingHoursSpecification": [{"@type": "OpeningHoursSpecification",
      "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
      "opens": "09:00", "closes": "18:00"}],
  "sameAs": ["https://vissa.lv/", "https://www.facebook.com/VISSAautoserviss/",
             "https://www.instagram.com/vissa_autoserviss/",
             "https://maps.google.com/?cid=3434933897876587262"],
  "hasOfferCatalog": {"@type": "OfferCatalog", "name": "Pakalpojumi",
     "itemListElement": [{"@type": "Offer",
         "itemOffered": {"@type": "Service", "name": s, "serviceType": s,
                         "provider": {"@id": (base + "#business") if base else "#business"}}}
        for s in services]}
}
if base:
    business["url"] = base
    business["logo"] = _abs("assets/logo-vissa.webp")
    business["image"] = _abs("assets/og.jpg")
ld = '<script type="application/ld+json">' + json.dumps(business, ensure_ascii=False) + '</script>\n'
html = html.replace("</head>", ld + "</head>", 1)
print("schema.org: AutoRepair + %d услуг" % len(services))

page.write_text(html, encoding="utf-8")
PY

cp -R frames dist/frames
[ -d frames-m ] && cp -R frames-m dist/frames-m   # вертикальный набор для телефонов
cp -R assets dist/assets
touch dist/.nojekyll

# robots.txt — со ссылкой на sitemap, когда известен адрес сайта
{
  echo "User-agent: *"
  echo "Allow: /"
  [ -n "$SITE_URL" ] && echo "Sitemap: ${SITE_URL%/}/sitemap.xml"
} > dist/robots.txt

# sitemap.xml — одна страница (сайт одностраничный). Пишется при известном адресе.
if [ -n "$SITE_URL" ]; then
  cat > dist/sitemap.xml <<SITEMAP
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE_URL%/}/</loc>
    <lastmod>$(date -u +%Y-%m-%d)</lastmod>
    <changefreq>monthly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
SITEMAP
fi

# 404 — GitHub Pages отдаёт этот файл на неизвестных путях. Отдельный документ,
# лёгкий (без ролика). Пути к логотипу/дому абсолютные, когда известен SITE_URL.
HOME_URL="${SITE_URL:-/}"
cat > dist/404.html <<HTML404
<!doctype html>
<html lang="lv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>404 — VISSA Autoserviss</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="#08080A">
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100svh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1.3rem;background:#08080A;color:#F3F1ED;font-family:"Inter",system-ui,-apple-system,Arial,sans-serif;text-align:center;padding:2rem}
img{height:34px;width:auto}
.code{font-family:"Exo 2",system-ui,Arial,sans-serif;font-size:clamp(4rem,18vw,9rem);font-weight:800;line-height:1;color:#F6A429;margin:.3rem 0}
p{margin:0;color:#9D968B;letter-spacing:.02em;max-width:34ch}
a.home{margin-top:.5rem;display:inline-block;padding:.75rem 1.6rem;border-radius:10px;background:#F6A429;color:#1A1206;font-family:"Exo 2",Arial,sans-serif;font-weight:600;text-decoration:none}
a.tel{color:#F6A429;text-decoration:none;font-size:.9rem}
</style>
</head>
<body>
  <img src="${HOME_URL%/}/assets/logo-vissa.webp" alt="VISSA Autoserviss">
  <div class="code">404</div>
  <p>Lapa nav atrasta · Страница не найдена · Page not found</p>
  <a class="home" href="${HOME_URL}">Sākums · На главную · Home</a>
  <a class="tel" href="tel:+37120444844">+371 20 444 844</a>
</body>
</html>
HTML404

echo "dist/ собран: $(find dist -type f | wc -l | tr -d ' ') файлов, $(du -sh dist | cut -f1)"
