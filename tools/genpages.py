#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Генерирует статические страницы «Услуги» и «Наши работы» из content/catalog.json.
Вызывается из build.sh. Пишет в dist/services/… и dist/works/….
Каждая страница — самостоятельный документ: свой <title>, description, canonical,
тёмная тема/оранжевые акценты, локальные шрифты, переключение LV/RU/EN на клиенте.
Контент — только из catalog.json (подтверждённые данные). Ничего не выдумывает.

ENV: SITE_URL (для canonical/hreflang/og), опционально.
Печатает в stdout по одному URL (путь от корня) на строку — build.sh берёт их в sitemap.
"""
import os, json, html, pathlib, re

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
DATA = json.loads((ROOT / "content" / "catalog.json").read_text(encoding="utf-8"))

def _extract_privacy():
    """Единый источник текста политики — I18N в index.html. Достаём pvTitle,
    pvDraft и privacyHtml по трём языкам (порядок в файле: lv, ru, en), чтобы
    отдельная страница /privacy/ и панель #privacy никогда не расходились."""
    txt = (ROOT / "index.html").read_text(encoding="utf-8")
    def grab(key):
        return re.findall(key + r':"((?:[^"\\]|\\.)*)"', txt)
    titles, drafts, bodies = grab("pvTitle"), grab("pvDraft"), grab("privacyHtml")
    if not (len(titles) >= 3 and len(drafts) >= 3 and len(bodies) >= 3):
        raise SystemExit("genpages: не нашёл pvTitle/pvDraft/privacyHtml (3 языка) в index.html")
    L = ("lv", "ru", "en")
    return ({l: titles[i] for i, l in enumerate(L)},
            {l: drafts[i] for i, l in enumerate(L)},
            {l: bodies[i] for i, l in enumerate(L)})

PRIV_TITLE, PRIV_DRAFT, PRIV_BODY = _extract_privacy()
SITE = os.environ.get("SITE_URL", "").strip()
BASE = (SITE + "/") if (SITE and not SITE.endswith("/")) else SITE   # с завершающим / или ""

LANGS = ("lv", "ru", "en")
SVC = DATA["services"]
CASES = DATA["cases"]
FILTERS = DATA["filters"]
SVC_BY_SLUG = {s["slug"]: s for s in SVC}

def e(s): return html.escape(str(s), quote=True)

# Подписи интерфейса на трёх языках
UI = {
  "home":    {"lv": "Sākums",      "ru": "Главная",       "en": "Home"},
  "services":{"lv": "Pakalpojumi", "ru": "Услуги",        "en": "Services"},
  "works":   {"lv": "Mūsu darbi",  "ru": "Наши работы",   "en": "Our work"},
  "contact": {"lv": "Kontakti",    "ru": "Контакты",      "en": "Contact"},
  "book":    {"lv": "Pieteikties", "ru": "Записаться",    "en": "Book"},
  "cardMore":{"lv": "Uzzināt vairāk", "ru": "Подробнее",  "en": "Learn more"},
  "priceAsk":{"lv": "Precizēt cenu","ru": "Уточнить стоимость","en": "Ask the price"},
  "estimate":{"lv": "Pieprasīt iepriekšēju novērtējumu","ru": "Запросить предварительную оценку","en": "Request an estimate"},
  "whatIncl":{"lv": "Ko ietver",   "ru": "Что входит",    "en": "What's included"},
  "related": {"lv": "Mūsu darbu piemēri","ru": "Примеры наших работ","en": "Examples of our work"},
  "relatedLead": {"lv": "Reāli šī pakalpojuma darbi VISSA servisā.","ru": "Реальные работы по этой услуге в сервисе VISSA.","en": "Real jobs for this service at VISSA."},
  "allSvc":  {"lv": "Visi pakalpojumi","ru": "Все услуги","en": "All services"},
  "svcLead": {"lv": "Pilns pakalpojumu klāsts jebkuras markas auto. Izvēlieties pakalpojumu, lai redzētu, kādi darbi tajā ietilpst, un piesakieties.",
              "ru": "Полный набор услуг для авто любой марки. Выберите услугу, чтобы узнать, какие работы в неё входят, и записаться.",
              "en": "A full range of services for any make. Choose a service to see what's included and book an appointment."},
  "worksLead":{"lv": "Reāli darbi no VISSA servisa. Filtrējiet pēc veida un atveriet konkrētu darbu.",
               "ru": "Реальные работы сервиса VISSA. Отфильтруйте по виду и откройте конкретную работу.",
               "en": "Real jobs done at VISSA. Filter by type and open a specific one."},
  "backWorks":{"lv": "← Visi darbi","ru": "← Все работы","en": "← All work"},
  "backSvc":  {"lv": "← Visi pakalpojumi","ru": "← Все услуги","en": "← All services"},
  "svcOf":    {"lv": "Pakalpojums","ru": "Услуга","en": "Service"},
  "addr":     {"lv": "Gaujas iela 9c, Rīga","ru": "Gaujas iela 9c, Рига","en": "Gaujas iela 9c, Riga"},
  "hours":    {"lv": "P–Pk 9:00–18:00","ru": "Пн–Пт 9:00–18:00","en": "Mon–Fri 9:00–18:00"},
  "metaTitleSvc": {"lv": "Pakalpojumi","ru": "Услуги","en": "Services"},
  "metaTitleWorks": {"lv": "Mūsu darbi","ru": "Наши работы","en": "Our work"},
}

def ui(key, lang): return UI[key][lang]

def tri(obj):
    """Три языковых инлайн-span из dict {lv,ru,en}."""
    return "".join('<span class="i18n %s">%s</span>' % (l, e(obj.get(l, obj.get("lv","")))) for l in LANGS)

def tri_ul(works_by_lang, cls="works"):
    """Три <ul> (по языку) из dict {lv:[...],ru:[...],en:[...]}."""
    out = ""
    for l in LANGS:
        items = "".join("<li>%s</li>" % e(x) for x in works_by_lang.get(l, []))
        out += '<ul class="%s i18n %s">%s</ul>' % (cls, l, items)
    return out

def detail_blocks(c):
    """Блоки работ кейса по группам (заголовок + подпункты), три языка.
    Группа без подпунктов выводится как самостоятельный пункт-заголовок."""
    out = ""
    for l in LANGS:
        groups = c[l].get("detail")
        if not groups:  # запасной вариант, пока у кейса нет групп-блоков
            groups = [{"h": x, "items": []} for x in c[l].get("works", [])]
        inner = ""
        for g in groups:
            items = "".join("<li>%s</li>" % e(x) for x in g.get("items", []))
            ul = ("<ul>%s</ul>" % items) if items else ""
            inner += '<div class="wblock"><h3>%s</h3>%s</div>' % (e(g["h"]), ul)
        out += '<div class="wblocks i18n %s">%s</div>' % (l, inner)
    return out

def head(title_by_lang, desc_by_lang, canon_path, prefix):
    """<head> для подстраницы. canon_path — путь от корня сайта (с ведущим /…/ или относительный)."""
    tlv = "%s — VISSA Autoserviss" % title_by_lang["lv"]
    tru = "%s — VISSA Autoserviss" % title_by_lang["ru"]
    ten = "%s — VISSA Autoserviss" % title_by_lang["en"]
    dlv = desc_by_lang["lv"]
    canon = (BASE + canon_path) if BASE else ""
    canon_tag = ('<link rel="canonical" href="%s">\n' % e(canon)) if canon else ""
    hreflang = ""
    if canon:
        for l in LANGS:
            hreflang += '<link rel="alternate" hreflang="%s" href="%s">\n' % (l, e(canon))
        hreflang += '<link rel="alternate" hreflang="x-default" href="%s">\n' % e(canon)
    og_img = (BASE + "assets/og.jpg") if BASE else (prefix + "assets/og.jpg")
    return f"""<!doctype html>
<html lang="lv" data-lang="lv" data-title-lv="{e(tlv)}" data-title-ru="{e(tru)}" data-title-en="{e(ten)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{e(tlv)}</title>
<meta name="description" content="{e(dlv)}">
<meta name="theme-color" content="#08080A">
<meta property="og:type" content="website">
<meta property="og:site_name" content="VISSA Autoserviss">
<meta property="og:title" content="{e(tlv)}">
<meta property="og:description" content="{e(dlv)}">
<meta property="og:image" content="{e(og_img)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" href="{prefix}assets/favicon.png">
<link rel="apple-touch-icon" href="{prefix}assets/favicon.png">
<link rel="stylesheet" href="{prefix}assets/fonts/fonts.css">
{canon_tag}{hreflang}<link rel="stylesheet" href="{prefix}assets/pages.css">
</head>
<body>
"""

def header(prefix, active):
    def navlink(key, href, cur):
        a = ' aria-current="page"' if cur else ""
        return f'<a href="{href}"{a}>{tri(UI[key])}</a>'
    return f"""<header class="hd">
  <div class="hd-in">
    <a class="brand" href="{prefix}" aria-label="VISSA Autoserviss"><img src="{prefix}assets/logo-vissa.webp" alt="VISSA Autoserviss" height="26"></a>
    <nav class="nav" aria-label="VISSA">
      {navlink("home", prefix, False)}
      {navlink("services", prefix+"services/", active=="services")}
      {navlink("contact", prefix+"#contact", False)}
    </nav>
    <div class="hd-contact">
      <a class="hd-tel" href="tel:+37120444844">+371 20 444 844</a>
      <span class="hd-hours mut">{tri(UI["hours"])}</span>
    </div>
    <div class="langs" role="group" aria-label="Valoda / Язык / Language">
      <button type="button" data-set="lv">LV</button>
      <button type="button" data-set="ru">RU</button>
      <button type="button" data-set="en">EN</button>
    </div>
    <button class="burger" type="button" aria-label="Menu" aria-expanded="false"><span></span><span></span><span></span></button>
  </div>
  <nav class="mnav" aria-label="VISSA">
    {navlink("home", prefix, False)}
    {navlink("services", prefix+"services/", active=="services")}
    {navlink("contact", prefix+"#contact", False)}
  </nav>
</header>
"""

def footer(prefix):
    return f"""<footer class="ft">
  <div class="ft-in">
    <div><strong>VISSA Autoserviss</strong><br><span class="mut">{tri(UI["addr"])} · {tri(UI["hours"])}</span></div>
    <div class="ft-links">
      <a href="{prefix}services/">{tri(UI["services"])}</a>
      <a href="{prefix}#contact">{tri(UI["contact"])}</a>
      <a href="tel:+37120444844">+371 20 444 844</a>
    </div>
  </div>
</footer>
<script src="{prefix}assets/pages.js" defer></script>
</body>
</html>
"""

CSS = """
:root{--ink:#08080A;--bg2:#0E0D0C;--card:#141210;--amber:#F6A429;--amber-lite:#FFD9A0;--amber-ink:#1A1206;--fg:#F3F1ED;--mut:#9D968B;--line:rgba(255,255,255,.1)}
*{box-sizing:border-box}
html{overflow-x:hidden}
body{margin:0;background:radial-gradient(130% 80% at 50% -10%,#17120A 0%,#0B0A09 40%,#060608 100%) no-repeat,#060608;color:var(--fg);font-family:"Inter",system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;line-height:1.55;min-height:100vh;display:flex;flex-direction:column}
a{color:inherit}
img{max-width:100%;display:block}
.i18n{display:none}
html[data-lang="lv"] .i18n.lv,html[data-lang="ru"] .i18n.ru,html[data-lang="en"] .i18n.en{display:revert}
.wrap{width:100%;max-width:1120px;margin:0 auto;padding:0 20px}
h1,h2,h3{font-family:"Exo 2",system-ui,Arial,sans-serif;font-weight:700;letter-spacing:.01em;line-height:1.1}
/* header */
.hd{position:sticky;top:0;z-index:40;background:rgba(8,8,10,.92);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.hd-in{max-width:1120px;margin:0 auto;padding:.7rem 20px;display:flex;align-items:center;gap:1.2rem}
.brand img{height:26px;width:auto}
.nav{display:flex;gap:1.3rem;margin-left:auto}
.nav a{text-decoration:none;color:#D8D3CA;font-family:"Exo 2",Arial,sans-serif;font-weight:600;font-size:.82rem;letter-spacing:.08em;text-transform:uppercase;opacity:.85}
.nav a:hover,.nav a[aria-current]{opacity:1;color:var(--amber)}
.langs{display:flex;gap:.25rem;margin-left:.4rem}
.langs button{background:transparent;border:1px solid var(--line);color:var(--mut);font:600 .72rem/1 "Exo 2",Arial,sans-serif;padding:.35rem .5rem;border-radius:7px;cursor:pointer;letter-spacing:.06em}
.langs button[aria-pressed="true"]{color:var(--amber-ink);background:var(--amber);border-color:var(--amber)}
.hd-contact{display:flex;align-items:center;gap:.5rem;margin-left:1.1rem}
.hd-tel{font-family:"Exo 2",Arial,sans-serif;font-weight:700;font-size:.86rem;color:var(--amber);text-decoration:none;white-space:nowrap;letter-spacing:.01em}
.hd-tel:hover{color:var(--amber-lite)}
.hd-hours{color:var(--mut);font-size:.76rem;white-space:nowrap}
@media(max-width:1040px){.hd-hours{display:none}}
@media(max-width:760px){.hd-contact{display:none}}
.burger{display:none;margin-left:.3rem;background:none;border:0;cursor:pointer;flex-direction:column;gap:5px;padding:6px}
.burger span{width:22px;height:2px;background:var(--fg);display:block}
.mnav{display:none;flex-direction:column;border-top:1px solid var(--line);background:rgba(8,8,10,.98)}
.mnav a{padding:.9rem 20px;text-decoration:none;color:#D8D3CA;font-family:"Exo 2",Arial,sans-serif;font-weight:600;font-size:.84rem;letter-spacing:.08em;text-transform:uppercase;border-bottom:1px solid var(--line)}
.mnav.open{display:flex}
@media(max-width:760px){.nav{display:none}.burger{display:flex;margin-left:auto}.langs{margin-left:0}}
/* content */
main{flex:1 0 auto;padding:clamp(2rem,5vw,4rem) 0}
.eyebrow{font-family:"Exo 2",Arial,sans-serif;font-weight:600;letter-spacing:.14em;text-transform:uppercase;font-size:.72rem;color:var(--amber);margin:0 0 .6rem}
.lead{color:#D8D3CA;max-width:60ch;font-size:1.02rem}
h1.page{font-size:clamp(1.9rem,5vw,2.9rem);margin:.2rem 0 .5rem}
.crumbs{margin:0 0 1.4rem}
.crumbs a{color:var(--mut);text-decoration:none;font-size:.85rem}
.crumbs a:hover{color:var(--amber)}
/* services grid */
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:1rem;margin-top:1.8rem}
.scard{display:flex;flex-direction:column;gap:.5rem;padding:1.2rem 1.2rem 1.3rem;background:linear-gradient(180deg,var(--card),#100E0C);border:1px solid var(--line);border-radius:14px;text-decoration:none;color:inherit;transition:border-color .2s,transform .2s}
.scard:hover{border-color:rgba(246,164,41,.5);transform:translateY(-2px)}
.scard h3{margin:0;font-size:1.08rem}
.scard p{margin:0;color:#C6C0B4;font-size:.88rem}
.scard .flow-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;overflow:hidden;align-self:flex-start;margin-top:auto;cursor:pointer;white-space:nowrap;font-family:"Exo 2",Arial,sans-serif;font-size:.74rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:.52rem 1.1rem;border-radius:999px;border:1.5px solid var(--line);background:rgba(255,255,255,.03);color:var(--amber);transition:color .5s cubic-bezier(.23,1,.32,1),border-color .5s cubic-bezier(.23,1,.32,1),border-radius .5s cubic-bezier(.23,1,.32,1)}
.scard:hover .flow-btn,.scard:focus-visible .flow-btn{border-color:transparent;color:var(--amber-ink);border-radius:10px}
.scard .fb-txt{position:relative;z-index:1;transform:translateX(-8px);transition:transform .7s ease}
.scard:hover .fb-txt,.scard:focus-visible .fb-txt{transform:translateX(8px)}
.scard .fb-arr{position:absolute;width:15px;height:15px;z-index:9;color:var(--amber);transition:left .7s cubic-bezier(.34,1.56,.64,1),right .7s cubic-bezier(.34,1.56,.64,1),color .5s ease}
.scard:hover .fb-arr,.scard:focus-visible .fb-arr{color:var(--amber-ink)}
.scard .fb-arr-l{left:-30%}
.scard:hover .fb-arr-l,.scard:focus-visible .fb-arr-l{left:.82rem}
.scard .fb-arr-r{right:.82rem}
.scard:hover .fb-arr-r,.scard:focus-visible .fb-arr-r{right:-30%}
.scard .fb-circle{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:12px;height:12px;background:var(--amber);border-radius:50%;opacity:0;z-index:0;transition:width .7s cubic-bezier(.19,1,.22,1),height .7s cubic-bezier(.19,1,.22,1),opacity .7s cubic-bezier(.19,1,.22,1)}
.scard:hover .fb-circle,.scard:focus-visible .fb-circle{width:240px;height:240px;opacity:1}
@media(prefers-reduced-motion:reduce){.scard .flow-btn,.scard .fb-txt,.scard .fb-arr,.scard .fb-circle{transition-duration:.001s}}
.tag-new{display:inline-block;font:700 .62rem/1 "Exo 2",Arial,sans-serif;letter-spacing:.1em;color:var(--amber-ink);background:var(--amber);padding:.25rem .45rem;border-radius:6px;vertical-align:middle;margin-left:.5rem}
/* buttons */
.btns{display:flex;flex-wrap:wrap;gap:.7rem;margin-top:1.6rem}
.btn{display:inline-flex;align-items:center;gap:.5rem;padding:.8rem 1.5rem;border-radius:11px;font-family:"Exo 2",Arial,sans-serif;font-weight:600;font-size:.92rem;text-decoration:none;cursor:pointer;border:1px solid rgba(246,164,41,.5);background:transparent;color:var(--amber-lite);transition:box-shadow .2s,transform .2s}
.btn:hover{box-shadow:0 0 16px rgba(246,164,41,.4);transform:translateY(-1px)}
.btn-primary{background:var(--amber);color:var(--amber-ink);border-color:var(--amber)}
/* service detail */
.detail{display:grid;grid-template-columns:1.3fr .7fr;gap:2.4rem;margin-top:1.6rem;align-items:start}
@media(max-width:820px){.detail{grid-template-columns:1fr}}
.panel{background:linear-gradient(180deg,var(--card),#100E0C);border:1px solid var(--line);border-radius:16px;padding:1.4rem 1.5rem}
.panel h2{font-size:1rem;margin:0 0 .9rem;color:var(--amber-lite)}
ul.works{list-style:none;padding:0;margin:0}
ul.works li{padding:.6rem 0 .6rem 1.5rem;border-top:1px solid var(--line);position:relative;color:#DED9D0;font-size:.95rem}
ul.works li:before{content:"";position:absolute;left:0;top:1.05rem;width:7px;height:7px;background:var(--amber);border-radius:2px;transform:rotate(45deg)}
.rev-note{margin-top:1rem;font-size:.82rem;color:var(--mut);border-left:2px solid rgba(246,164,41,.5);padding-left:.8rem}
/* case work blocks */
.wblock{margin-top:.2rem}
.wblock+.wblock{border-top:1px solid var(--line);margin-top:.9rem;padding-top:.9rem}
.wblock h3{font-size:.92rem;margin:0 0 .5rem;color:var(--amber-lite);font-family:"Exo 2",Arial,sans-serif;letter-spacing:.01em}
.wblock ul{list-style:none;padding:0;margin:0}
.wblock li{padding:.33rem 0 .33rem 1.3rem;position:relative;color:#DED9D0;font-size:.92rem;line-height:1.45}
.wblock li:before{content:"";position:absolute;left:0;top:.72rem;width:6px;height:6px;background:var(--amber);border-radius:2px;transform:rotate(45deg)}
/* privacy policy page */
.privacy-wrap{max-width:820px}
.draft-note{display:inline-block;margin:1rem 0 1.4rem;padding:.5rem .9rem;border:1px solid var(--amber);border-radius:6px;color:var(--amber);font-family:"Exo 2",Arial,sans-serif;font-size:.7rem;letter-spacing:.12em;text-transform:uppercase}
.privacy-body{color:#CFC9BE;font-size:.95rem;line-height:1.75}
.privacy-body h3{font-family:"Exo 2",Arial,sans-serif;color:var(--fg);font-size:1.02rem;margin:1.8rem 0 .6rem}
.privacy-body p{margin:.6rem 0}
.privacy-body ul{margin:.5rem 0 .6rem 1.15rem;padding:0}
.privacy-body li{margin:.3rem 0}
.privacy-body a{color:var(--amber)}
.privacy-body .ph{color:var(--amber);background:rgba(246,164,41,.14);padding:0 .3rem;border-radius:3px;font-style:normal}
.privacy-back{margin-top:2rem}
.privacy-back a{color:var(--amber);font-family:"Exo 2",Arial,sans-serif;font-size:.85rem;text-decoration:none}
/* works gallery */
.filters{display:flex;flex-wrap:wrap;gap:.5rem;margin:1.6rem 0 0}
.filters button{background:transparent;border:1px solid var(--line);color:#D8D3CA;font:600 .82rem/1 "Exo 2",Arial,sans-serif;padding:.55rem .95rem;border-radius:9px;cursor:pointer;letter-spacing:.04em}
.filters button[aria-pressed="true"]{background:var(--amber);color:var(--amber-ink);border-color:var(--amber)}
.wgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:1rem;margin-top:1.4rem}
.wcard{overflow:hidden;border:1px solid var(--line);border-radius:14px;background:var(--card);text-decoration:none;color:inherit;display:flex;flex-direction:column;transition:border-color .2s,transform .2s}
.wcard:hover{border-color:rgba(246,164,41,.5);transform:translateY(-2px)}
.wcard .ph{aspect-ratio:4/3;overflow:hidden;background:#0c0b0a}
.wcard .ph img{width:100%;height:100%;object-fit:cover}
.wcard .meta{padding:.85rem 1rem 1rem}
.wcard .car{font-family:"Exo 2",Arial,sans-serif;font-weight:700;font-size:1rem}
.wcard .kind{color:var(--amber);font-size:.82rem;margin-top:.2rem}
.hidden{display:none!important}
/* case detail */
.gal{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1rem;margin-top:1.4rem}
.gal figure{margin:0;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--card)}
.gal img{width:100%;height:auto}
.gal figcaption{padding:.6rem .9rem;color:var(--mut);font-size:.82rem}
/* service-page examples */
.examples{margin-top:2.8rem}
.examples>h2{font-size:1.3rem;color:var(--amber-lite);font-family:"Exo 2",Arial,sans-serif;margin:0}
.examples .ex-lead{color:var(--mut);font-size:.9rem;margin:.4rem 0 0}
.ex-list{display:flex;flex-direction:column;gap:1.4rem;margin-top:1.4rem}
.ex{border:1px solid var(--line);border-radius:16px;background:var(--card);padding:1.2rem 1.2rem 1.4rem}
.ex-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:.2rem .8rem;margin-bottom:.2rem}
.ex-head .car{font-family:"Exo 2",Arial,sans-serif;font-weight:700;font-size:1.08rem}
.ex-head .kind{color:var(--amber);font-size:.86rem}
.ex .gal{margin-top:1rem}
.ex .gal figure{background:#0c0b0a}
.ex-info{margin-top:1.1rem}
/* footer */
.ft{flex-shrink:0;border-top:1px solid var(--line);background:rgba(8,8,10,.6);margin-top:3rem}
.ft-in{max-width:1120px;margin:0 auto;padding:1.6rem 20px;display:flex;flex-wrap:wrap;gap:1.2rem;justify-content:space-between;align-items:center;font-size:.9rem}
.ft .mut{color:var(--mut)}
.ft-links{display:flex;flex-wrap:wrap;gap:1.1rem}
.ft-links a{color:#D8D3CA;text-decoration:none}
.ft-links a:hover{color:var(--amber)}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
"""

JS = """
(function(){
  var H=document.documentElement;
  function setLang(l){
    H.setAttribute('data-lang',l); H.lang=l;
    var t=H.getAttribute('data-title-'+l); if(t){document.title=t;}
    try{localStorage.setItem('vissa.lang',l)}catch(e){}
    document.querySelectorAll('.langs button').forEach(function(b){b.setAttribute('aria-pressed', b.dataset.set===l?'true':'false')});
  }
  var saved='lv';
  try{var s=localStorage.getItem('vissa.lang'); if(s==='lv'||s==='ru'||s==='en') saved=s;}catch(e){}
  if(saved==='lv'){try{var n=(navigator.language||'').slice(0,2).toLowerCase(); if(n==='ru'||n==='en') saved=n;}catch(e){}}
  // ?lang= имеет приоритет (приход со страницы/формы на выбранном языке)
  try{var qp=new URLSearchParams(location.search).get('lang'); if(qp==='lv'||qp==='ru'||qp==='en') saved=qp;}catch(e){}
  setLang(saved);
  document.querySelectorAll('.langs button').forEach(function(b){b.addEventListener('click',function(){setLang(b.dataset.set)})});
  var bg=document.querySelector('.burger'), mn=document.querySelector('.mnav');
  if(bg&&mn){bg.addEventListener('click',function(){var o=mn.classList.toggle('open');bg.setAttribute('aria-expanded',o?'true':'false')});}
  // works filters
  var fb=document.querySelectorAll('.filters button');
  if(fb.length){fb.forEach(function(b){b.addEventListener('click',function(){
    fb.forEach(function(x){x.setAttribute('aria-pressed','false')}); b.setAttribute('aria-pressed','true');
    var f=b.dataset.filter;
    document.querySelectorAll('.wcard').forEach(function(c){c.classList.toggle('hidden', !(f==='all'||c.dataset.cat===f))});
  })});}
})();
"""

def write(path_parts, content):
    p = DIST.joinpath(*path_parts)
    p.mkdir(parents=True, exist_ok=True)
    (p / "index.html").write_text(content, encoding="utf-8")

urls = []

def book_href(prefix, slug=None):
    q = ("?service=" + slug) if slug else ""
    return f"{prefix}{q}#contact"

# ---------- /services/ ----------
def services_index():
    prefix = "../"
    cards = ""
    for s in SVC:
        new = '<span class="tag-new">NEW</span>' if s.get("new") else ""
        names = {l: s[l]["name"] for l in LANGS}
        # Короткое описание для карточки (card). Если его нет — запасной вариант lead.
        desc = {l: (s.get("card", {}).get(l) or s[l]["lead"]) for l in LANGS}
        cards += f"""<a class="scard" href="{prefix}services/{s['slug']}/">
  <h3>{tri(names)}{new}</h3>
  <p>{tri(desc)}</p>
  <span class="flow-btn"><svg class="fb-arr fb-arr-l" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg><span class="fb-txt">{tri(UI['cardMore'])}</span><span class="fb-circle"></span><svg class="fb-arr fb-arr-r" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></span>
</a>"""
    body = head(UI["metaTitleSvc"],
                {l: ("Pilns pakalpojumu klāsts VISSA Autoservisā — " if l=="lv" else ("Все услуги автосервиса VISSA — " if l=="ru" else "All VISSA services — ")) + str(len(SVC)) for l in LANGS},
                "services/", prefix)
    body += header(prefix, "services")
    body += f"""<main><div class="wrap">
  <nav class="crumbs"><a href="{prefix}">{tri(UI['home'])}</a> · {tri(UI['services'])}</nav>
  <h1 class="page">{tri({'lv':'Pakalpojumi','ru':'Услуги','en':'Services'})}</h1>
  <p class="lead">{tri(UI['svcLead'])}</p>
  <div class="grid">{cards}</div>
</div></main>"""
    body += footer(prefix)
    write(["services"], body)
    urls.append("services/")

# ---------- /services/<slug>/ ----------
def service_page(s):
    prefix = "../../"
    slug = s["slug"]
    names = {l: s[l]["name"] for l in LANGS}
    leads = {l: s[l]["lead"] for l in LANGS}
    works = {l: s[l]["works"] for l in LANGS}
    # related cases
    rel = [c for c in CASES if c["service"] == slug]
    rel_html = ""
    if rel:
        items = ""
        for c in rel:
            gal = ""
            for pimg in c["photos"]:
                cap = {l: pimg.get(l, pimg.get("lv", "")) for l in LANGS}
                alt = e(c["lv"]["title"] + " — " + cap["lv"])
                gal += f'<figure><img src="{prefix}{pimg["src"]}" alt="{alt}" loading="lazy"><figcaption>{tri(cap)}</figcaption></figure>'
            kind = tri({l: (c[l].get('kind') or (c[l]['works'][0] if c[l].get('works') else '')) for l in LANGS})
            items += f"""<article class="ex">
  <div class="ex-head"><span class="car">{e(c['lv']['car'])}</span><span class="kind">{kind}</span></div>
  <div class="gal">{gal}</div>
  <div class="ex-info">{detail_blocks(c)}</div>
</article>"""
        rel_html = f"""<section class="examples">
  <h2>{tri(UI['related'])}</h2>
  <p class="ex-lead">{tri(UI['relatedLead'])}</p>
  <div class="ex-list">{items}</div>
</section>"""
    rev = ""
    if s.get("review"):
        rev = f'<p class="rev-note">{e(s["review"])}</p>'
    body = head(names, leads, f"services/{slug}/", prefix)
    body += header(prefix, "services")
    body += f"""<main><div class="wrap">
  <nav class="crumbs"><a href="{prefix}">{tri(UI['home'])}</a> · <a href="{prefix}services/">{tri(UI['services'])}</a> · {tri(names)}</nav>
  <p class="eyebrow">{tri(UI['svcOf'])}{' · NEW' if s.get('new') else ''}</p>
  <h1 class="page">{tri(names)}</h1>
  <p class="lead">{tri(leads)}</p>
  <div class="detail">
    <div class="panel">
      <h2>{tri(UI['whatIncl'])}</h2>
      {tri_ul(works)}
      {rev}
    </div>
    <div class="panel">
      <div class="btns" style="margin-top:0;flex-direction:column;align-items:stretch">
        <a class="btn btn-primary" href="{book_href(prefix, slug)}">{tri(s.get("book") or UI['book'])}</a>
      </div>
      <p style="color:var(--mut);font-size:.84rem;margin-top:1rem">{tri({'lv':'Lai pieteiktos, zvaniet vai aizpildiet pieteikuma veidlapu. Mēs jums atzvanīsim un vienosimies par apmeklējuma laiku.','ru':'Запись по телефону или через форму. Перезвоним и согласуем время.','en':'Book by phone or via the form. We will call back and agree a time.'})}</p>
      <p style="margin-top:.8rem"><a href="tel:+37120444844" style="color:var(--amber);text-decoration:none;font-weight:600">+371 20 444 844</a></p>
    </div>
  </div>
  {rel_html}
  <p style="margin-top:2rem"><a href="{prefix}services/" style="color:var(--mut);text-decoration:none">{tri(UI['backSvc'])}</a></p>
</div></main>"""
    body += footer(prefix)
    write(["services", slug], body)
    urls.append(f"services/{slug}/")

# ---------- redirects со старых /works/ на услуги ----------
def _redirect_html(target_rel, canon_path):
    """Статичная заглушка-редирект (meta refresh + canonical). В sitemap не идёт."""
    canon = (BASE + canon_path) if (BASE and canon_path) else ""
    ctag = ('<link rel="canonical" href="%s">' % e(canon)) if canon else ""
    return (
        '<!doctype html><html lang="lv"><head><meta charset="utf-8">'
        '<meta name="robots" content="noindex,follow">'
        '<meta http-equiv="refresh" content="0; url=%s">%s'
        '<title>VISSA Autoserviss</title></head>'
        '<body><p>Раздел «Наши работы» переехал в услуги. '
        '<a href="%s">Перейти</a>.</p></body></html>' % (e(target_rel), ctag, e(target_rel))
    )

def works_redirects():
    """Старый раздел убран: /works/ -> /services/, /works/<slug>/ -> услуга кейса.
    Пишем заглушки-редиректы, чтобы старые ссылки не вели в 404. В sitemap их нет."""
    write(["works"], _redirect_html("../services/", "services/"))
    for c in CASES:
        svc = SVC_BY_SLUG.get(c["service"])
        target = ("../../services/%s/" % svc["slug"]) if svc else "../../services/"
        canon = ("services/%s/" % svc["slug"]) if svc else "services/"
        write(["works", c["slug"]], _redirect_html(target, canon))


def _minify(code, tool, ext):
    """Прогоняем общий CSS/JS подстраниц через clean-css/terser (как build.sh).
    Если инструмент недоступен — возвращаем исходник без ошибки."""
    import subprocess, tempfile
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
    return code

def write_shared_assets():
    """Общие для всех подстраниц CSS и JS — один файл на весь сайт (кэшируется
    браузером один раз), а не инлайн в каждую из 21 страницы."""
    css, js = CSS, JS
    if os.environ.get("MINIFY", "1") != "0":
        css = _minify(CSS, ["npx", "--yes", "clean-css-cli"], ".css")
        js = _minify(JS, ["npx", "--yes", "terser", "-c", "-m", "--"], ".js")
    assets = DIST / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    (assets / "pages.css").write_text(css, encoding="utf-8")
    (assets / "pages.js").write_text(js, encoding="utf-8")

def privacy_page():
    """Отдельная читаемая страница политики /privacy/ (LV/RU/EN на клиенте).
    Текст — тот же, что в панели #privacy (извлечён из index.html)."""
    prefix = "../"
    desc = {"lv": "VISSA Autoserviss (SIA LAT TEAM) privātuma politika.",
            "ru": "Политика конфиденциальности VISSA Autoserviss (SIA LAT TEAM).",
            "en": "VISSA Autoserviss (SIA LAT TEAM) privacy policy."}
    back = {"lv": "← Uz sākumu", "ru": "← На главную", "en": "← Home"}
    body_html = "".join('<div class="privacy-body i18n %s">%s</div>' % (l, PRIV_BODY[l]) for l in LANGS)
    out = head(PRIV_TITLE, desc, "privacy/", prefix)
    out += header(prefix, "")
    out += f"""<main><div class="wrap privacy-wrap">
  <nav class="crumbs"><a href="{prefix}">{tri(UI['home'])}</a> · {tri(PRIV_TITLE)}</nav>
  <p class="draft-note">{tri(PRIV_DRAFT)}</p>
  <h1 class="page">{tri(PRIV_TITLE)}</h1>
  {body_html}
  <p class="privacy-back"><a href="{prefix}">{tri(back)}</a></p>
</div></main>"""
    out += footer(prefix)
    write(["privacy"], out)
    urls.append("privacy/")

def main():
    write_shared_assets()
    services_index()
    for s in SVC:
        service_page(s)
    works_redirects()
    privacy_page()
    for u in urls:
        print(u)

if __name__ == "__main__":
    main()
