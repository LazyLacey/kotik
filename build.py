#!/usr/bin/env python3
"""Собирает папку www/ (сайт/PWA) из kotik.html + src/*. Запуск: python3 build.py"""
import glob, json, os, re, shutil, sys, time
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__))
os.chdir(here)
SRC = os.environ.get("KOTIK_HTML", os.path.join(here, "..", "kotik.html"))
if not os.path.exists(SRC): SRC = os.path.join(here, "kotik.html")
ASSETS = os.path.join(here, "assets")
shutil.rmtree("www", ignore_errors=True); os.makedirs("www")
html = open(SRC, encoding="utf-8").read()
html = re.sub(r'<meta name="claude:search"[^>]*>\n?', "", html)
head = '''<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#3a1f26">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Котик">
<script src="config.js"></script>
<script src="ai.js"></script>
'''
html = html.replace('<title>', head + '<title>', 1)
# тренер без токена и подробные ошибки
html = html.replace('function coach(){if(!sample)', 'function coach(){if(window.kotikToken&&!window.kotikToken.has()&&window.tokenCard)return tokenCard();if(!sample)', 1)
html = html.replace('reply.content=e&&e.code==="rate_limited"?"Лимит сообщений, попробуй позже.":"Не получилось ответить, попробуй ещё раз."',
                    'reply.content=window.aiErr?aiErr(e):"Не получилось ответить, попробуй ещё раз."', 1)
html = html.replace('m.err=e&&e.code==="rate_limited"?"Лимит сообщений, попробуй позже.":e&&e.code==="not_granted"',
                    'm.err=window.aiErr&&e&&e.code?aiErr(e):e&&e.code==="rate_limited"?"Лимит сообщений, попробуй позже.":e&&e.code==="not_granted"', 1)
# регистрация service worker
html = html.replace('</body>', '<script src="update.js"></script>\n</body>', 1)
open("www/index.html", "w", encoding="utf-8").write(html)
# файлы
pat = ["food2-*.webp", "b-*.webp", "b-*.png", "dish-*.webp", "card-*.webp", "sc-*.webp", "plate-*.png", "bt-*.png", "bt-*.webp", "w-*.webp", "a-*.webp", "g-*.webp", "cat-*.webp", "f-*.png", "fon2.webp", "d-*.png", "di-*.webp", "nav-*.png", "nav-*.webp", "navm-*.webp", "navc-*.webp", "por-*.webp", "boss-*.webp", "qb3-*.png", "bn-*.png", "sq-*.png", "sqg-*.png", "qb3-*.webp", "room-*.webp","k-*.webp","ml-*.webp","qd-*.webp","vl-*.webp","shop-*.webp","wk-*.webp","sky-*.webp","mag-*.webp","tstar-*.webp", "fr-*.webp", "fr-*.png", "r-*.webp", "food-*.webp", "i-*.webp", "item-*.webp", "m-*.webp", "n-*.webp", "*.woff2", "ValeraSans-LICENSE.txt", "zxing.min.js"]
skip = {"m-peek.webp", "m-peek.bak.webp"}
n = 0
for p in pat:
    for f in glob.glob(os.path.join(ASSETS, p)):
        if os.path.basename(f) in skip: continue
        shutil.copy(f, "www"); n += 1
for f in ["ai.js", "config.js", "manifest.webmanifest", "update.js"]:
    shutil.copy(os.path.join("src", f), "www")
# иконки из кота
cat = Image.open(os.path.join(ASSETS, "cat-joy.webp")).convert("RGBA")
def icon(size, pad):
    bg = Image.new("RGBA", (size, size), (0x30, 0x1e, 0x39, 255))
    box = int(size * (1 - 2 * pad)); k = min(box / cat.width, box / cat.height)
    c = cat.resize((int(cat.width * k), int(cat.height * k)), Image.LANCZOS)
    bg.alpha_composite(c, ((size - c.width) // 2, (size - c.height) // 2)); return bg.convert("RGB")
icon(192, .08).save("www/icon-192.png"); icon(512, .08).save("www/icon-512.png")
icon(512, .2).save("www/icon-maskable-512.png"); icon(180, .08).save("www/apple-touch-icon.png")
import hashlib
files = sorted(f for f in os.listdir("www") if f not in ("sw.js", "version.json"))
H = {f: hashlib.sha1(open(os.path.join("www", f), "rb").read()).hexdigest()[:10] for f in files}
ver = hashlib.sha1(json.dumps(H, sort_keys=True).encode()).hexdigest()[:10]
# версия видна странице: update.js сравнивает её с version.json на сервере
idx = open("www/index.html", encoding="utf-8").read().replace("<head>", '<head><script>window.KOTIK_V="%s"</script>' % ver, 1)
open("www/index.html", "w", encoding="utf-8").write(idx)
H["index.html"] = hashlib.sha1(idx.encode()).hexdigest()[:10]
sw = open("src/sw.js", encoding="utf-8").read().replace("__VERSION__", ver).replace("__FILES__", json.dumps(H, ensure_ascii=False))
open("www/sw.js", "w", encoding="utf-8").write(sw)
json.dump({"v": ver, "t": int(time.time())}, open("www/version.json", "w"))
print("ok", len(os.listdir("www")), "files, version", ver)
