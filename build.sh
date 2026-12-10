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

# --- Минификация CSS/JS (исходный index.html остаётся читаемым; минифицируется только dist) ---
# JSON-LD (<script type=...>) и инлайновые style="" не трогаются: regex ловит только
# <style>…</style> и <script>…</script> без атрибутов. Если инструментов нет — тихо пропускаем.
if os.environ.get("MINIFY", "1") != "0":
    import subprocess, tempfile
    def _minify(code, tool, ext):
        path = None
        try:
            with tempfile.NamedTemporaryFile("w", suffix=ext, delete=False, encoding="utf-8") as tf:
                tf.write(code); path = tf.name
            r = subprocess.run(tool + [path], capture_output=True, text=True, timeout=180)
            if r.returncode == 0 and r.stdout.strip():
                return r.stdout.strip()
        except Exception:
            pass
        finally:
            if path:
                try: os.unlink(path)
                except OSError: pass
        return None
    before = len(html)
    html = re.sub(r"<style>(.*?)</style>",
                  lambda m: "<style>" + (_minify(m.group(1), ["npx","--yes","clean-css-cli"], ".css") or m.group(1)) + "</style>",
                  html, flags=re.S)
    html = re.sub(r"<script>(.*?)</script>",
                  lambda m: "<script>" + (_minify(m.group(1), ["npx","--yes","terser","-c","-m","--"], ".js") or m.group(1)) + "</script>",
                  html, flags=re.S)
    if len(html) < before:
        print("minify: %d -> %d байт (-%d%%)" % (before, len(html), round(100*(before-len(html))/before)))
    else:
        print("minify: пропущено (инструменты недоступны)")

page.write_text(html, encoding="utf-8")
PY

cp -R frames dist/frames
[ -d frames-m ] && cp -R frames-m dist/frames-m   # вертикальный набор для телефонов
# Те же кадры в AVIF — вдвое легче, их берут браузеры с поддержкой AVIF.
# Webp-наборы выше остаются запасным вариантом (iOS младше 16).
[ -d frames-av ]   && cp -R frames-av   dist/frames-av
[ -d frames-m-av ] && cp -R frames-m-av dist/frames-m-av
cp -R assets dist/assets
touch dist/.nojekyll

# Статические страницы «Услуги» (с примерами работ внутри) из content/catalog.json.
# Каждая — самостоятельный документ со своим <title>/description/canonical.
# Возвращает список путей подстраниц (для sitemap).
SUBPAGES=""
if [ -f content/catalog.json ]; then
  SUBPAGES=$(SITE_URL="$SITE_URL" python3 tools/genpages.py)
  echo "pages: $(printf '%s\n' "$SUBPAGES" | grep -c .) подстраниц"
fi

# robots.txt — со ссылкой на sitemap, когда известен адрес сайта
{
  echo "User-agent: *"
  echo "Allow: /"
  [ -n "$SITE_URL" ] && echo "Sitemap: ${SITE_URL%/}/sitemap.xml"
} > dist/robots.txt

# sitemap.xml — главная + готовые подстраницы услуг и работ. При известном адресе.
if [ -n "$SITE_URL" ]; then
  LASTMOD=$(date -u +%Y-%m-%d)
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    printf '  <url><loc>%s/</loc><lastmod>%s</lastmod><changefreq>monthly</changefreq><priority>1.0</priority></url>\n' "${SITE_URL%/}" "$LASTMOD"
    if [ -n "$SUBPAGES" ]; then
      printf '%s\n' "$SUBPAGES" | while IFS= read -r u; do
        [ -n "$u" ] || continue
        printf '  <url><loc>%s/%s</loc><lastmod>%s</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>\n' "${SITE_URL%/}" "$u" "$LASTMOD"
      done
    fi
    echo '</urlset>'
  } > dist/sitemap.xml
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
<link rel="icon" type="image/png" href="${HOME_URL%/}/assets/favicon.png">
<link rel="stylesheet" href="${HOME_URL%/}/assets/fonts/fonts.css">
<style>
:root{color-scheme:dark;--amber:#F6A429;--amber-lite:#FFD9A0;--ink:#08080A;--fg:#F3F1ED;--muted:#9D968B}
*{box-sizing:border-box}
html{overflow-x:hidden}
body{margin:0;min-height:100vh;min-height:100svh;display:flex;align-items:center;justify-content:center;
  background:radial-gradient(120% 90% at 50% 10%,#17120A 0%,#0B0A09 45%,#060608 100%);
  color:var(--fg);font-family:"Inter",system-ui,-apple-system,Arial,sans-serif;text-align:center;
  padding:2rem;overflow:hidden}
/* тонкая неоновая сетка на фоне */
body::before{content:"";position:fixed;inset:0;z-index:0;pointer-events:none;opacity:.5;
  background:
    linear-gradient(transparent 95%,rgba(246,164,41,.14) 95%) 0 0/100% 46px,
    linear-gradient(90deg,transparent 95%,rgba(246,164,41,.10) 95%) 0 0/46px 100%;
  -webkit-mask-image:radial-gradient(70% 60% at 50% 42%,#000 0%,transparent 75%);
          mask-image:radial-gradient(70% 60% at 50% 42%,#000 0%,transparent 75%)}
.wrap{position:relative;z-index:1;max-width:760px;width:100%}
.illus{position:absolute;left:50%;top:46%;width:118%;height:auto;transform:translate(-50%,-50%);
  color:var(--amber);opacity:.14;z-index:-1;
  filter:drop-shadow(0 0 22px rgba(246,164,41,.55)) drop-shadow(0 0 60px rgba(246,164,41,.3))}
.logo{height:32px;width:auto;margin-bottom:1.5rem;filter:drop-shadow(0 0 10px rgba(246,164,41,.25))}
.code{font-family:"Exo 2",system-ui,Arial,sans-serif;font-weight:800;line-height:.9;
  font-size:clamp(5.5rem,26vw,13rem);margin:0;letter-spacing:.02em;
  color:var(--amber-lite);
  text-shadow:0 0 8px rgba(246,164,41,.9),0 0 22px rgba(246,164,41,.75),
    0 0 48px rgba(246,164,41,.5),0 0 90px rgba(246,164,41,.35);
  animation:flicker 5.5s infinite steps(1)}
@keyframes flicker{0%,18%,22%,25%,53%,57%,100%{opacity:1}20%,23%,55%{opacity:.72}}
.lead{margin:1.1rem 0 .3rem;font-family:"Exo 2",Arial,sans-serif;font-size:clamp(1.1rem,3.4vw,1.5rem);
  font-weight:600;color:var(--fg);letter-spacing:.01em}
.sub{margin:0 auto;color:var(--muted);max-width:40ch;font-size:.95rem;line-height:1.6}
.btns{margin-top:2rem;display:flex;flex-wrap:wrap;gap:.8rem;justify-content:center}
.btn{display:inline-flex;align-items:center;gap:.5rem;padding:.8rem 1.6rem;border-radius:11px;
  font-family:"Exo 2",Arial,sans-serif;font-weight:600;font-size:.95rem;text-decoration:none;cursor:pointer;
  border:1px solid rgba(246,164,41,.5);background:transparent;color:var(--amber-lite);
  transition:box-shadow .2s,background .2s,transform .2s}
.btn:hover{box-shadow:0 0 18px rgba(246,164,41,.5);transform:translateY(-1px)}
.btn-primary{background:var(--amber);color:#1A1206;border-color:var(--amber);
  box-shadow:0 0 16px rgba(246,164,41,.55),0 0 40px rgba(246,164,41,.3)}
.btn-primary:hover{box-shadow:0 0 26px rgba(246,164,41,.8),0 0 60px rgba(246,164,41,.4)}
.tel{display:block;margin-top:1.6rem;color:var(--amber);text-decoration:none;font-size:.9rem;letter-spacing:.03em}
@media (prefers-reduced-motion:reduce){.code{animation:none}}
</style>
</head>
<body>
  <div class="wrap">
    <svg class="illus" viewBox="0 0 362 145" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <path fill="currentColor" d="M62.6 142c-2.133 0-3.2-1.067-3.2-3.2V118h-56c-2 0-3-1-3-3V92.8c0-1.333.4-2.733 1.2-4.2L58.2 4c.8-1.333 2.067-2 3.8-2h28c2 0 3 1 3 3v85.4h11.2c.933 0 1.733.333 2.4 1 .667.533 1 1.267 1 2.2v21.2c0 .933-.333 1.733-1 2.4-.667.533-1.467.8-2.4.8H93v20.8c0 2.133-1.067 3.2-3.2 3.2H62.6zM33 90.4h26.4V51.2L33 90.4zM181.67 144.6c-7.333 0-14.333-1.333-21-4-6.666-2.667-12.866-6.733-18.6-12.2-5.733-5.467-10.266-13-13.6-22.6-3.333-9.6-5-20.667-5-33.2 0-12.533 1.667-23.6 5-33.2 3.334-9.6 7.867-17.133 13.6-22.6 5.734-5.467 11.934-9.533 18.6-12.2 6.667-2.8 13.667-4.2 21-4.2 7.467 0 14.534 1.4 21.2 4.2 6.667 2.667 12.8 6.733 18.4 12.2 5.734 5.467 10.267 13 13.6 22.6 3.334 9.6 5 20.667 5 33.2 0 12.533-1.666 23.6-5 33.2-3.333 9.6-7.866 17.133-13.6 22.6-5.6 5.467-11.733 9.533-18.4 12.2-6.666 2.667-13.733 4-21.2 4zm0-31c9.067 0 15.6-3.733 19.6-11.2 4.134-7.6 6.2-17.533 6.2-29.8s-2.066-22.2-6.2-29.8c-4.133-7.6-10.666-11.4-19.6-11.4-8.933 0-15.466 3.8-19.6 11.4-4 7.6-6 17.533-6 29.8s2 22.2 6 29.8c4.134 7.467 10.667 11.2 19.6 11.2zM316.116 142c-2.134 0-3.2-1.067-3.2-3.2V118h-56c-2 0-3-1-3-3V92.8c0-1.333.4-2.733 1.2-4.2l56.6-84.6c.8-1.333 2.066-2 3.8-2h28c2 0 3 1 3 3v85.4h11.2c.933 0 1.733.333 2.4 1 .666.533 1 1.267 1 2.2v21.2c0 .933-.334 1.733-1 2.4-.667.533-1.467.8-2.4.8h-11.2v20.8c0 2.133-1.067 3.2-3.2 3.2h-27.2zm-29.6-51.6h26.4V51.2l-26.4 39.2z"/>
    </svg>
    <img class="logo" src="${HOME_URL%/}/assets/logo-vissa.webp" alt="VISSA Autoserviss">
    <h1 class="lead">Lapa nav atrasta · Страница не найдена · Page not found</h1>
    <p class="sub">Šīs lapas šeit nav. · Такой страницы здесь нет. · This page does not exist.</p>
    <div class="btns">
      <button class="btn" type="button" onclick="history.length>1?history.back():location.href='${HOME_URL}'">← Atpakaļ · Назад · Back</button>
      <a class="btn btn-primary" href="${HOME_URL}">Sākums · На главную · Home</a>
    </div>
    <a class="tel" href="tel:+37120444844">+371 20 444 844</a>
  </div>
</body>
</html>
HTML404

echo "dist/ собран: $(find dist -type f | wc -l | tr -d ' ') файлов, $(du -sh dist | cut -f1)"
