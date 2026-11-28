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
SITE_URL="$SITE_URL" SITE_ENDPOINT="$SITE_ENDPOINT" python3 - <<'PY'
import os, re, pathlib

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

page.write_text(html, encoding="utf-8")
PY

cp -R frames dist/frames
[ -d frames-m ] && cp -R frames-m dist/frames-m   # вертикальный набор для телефонов
cp -R assets dist/assets
touch dist/.nojekyll

cat > dist/robots.txt <<'ROBOTS'
User-agent: *
Allow: /
ROBOTS

echo "dist/ собран: $(find dist -type f | wc -l | tr -d ' ') файлов, $(du -sh dist | cut -f1)"
