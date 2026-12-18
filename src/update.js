// Кэш и обновления: service worker хранит файлы, здесь проверяем новую сборку.
(function () {
  if (!("serviceWorker" in navigator) || !location.protocol.startsWith("http")) return;
  let reg = null, shown = false, reloading = false;
  const busy = () => { const a = document.activeElement; return a && /INPUT|TEXTAREA/.test(a.tagName); };
  function banner(w) {
    if (shown) return; shown = true;
    const b = document.createElement("button");
    b.className = "kupd"; b.textContent = "Вышло обновление. Нажми, чтобы обновить";
    b.onclick = () => { b.textContent = "Обновляю…"; w.postMessage("skip"); };
    document.body.appendChild(b);
  }
  function ready(w) {
    // Если приложение только открыли и ничего не вводят, обновляемся сразу, иначе показываем плашку.
    if (document.visibilityState === "visible" && !busy() && performance.now() < 8000) w.postMessage("skip"); else banner(w);
  }
  function watch(r) {
    if (r.waiting && navigator.serviceWorker.controller) ready(r.waiting);
    r.addEventListener("updatefound", () => {
      const w = r.installing; if (!w) return;
      w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) ready(w); });
    });
  }
  async function check() {
    if (!reg) return;
    try {
      const v = await fetch("version.json", { cache: "no-store" }).then(r => r.json());
      if (v.v && v.v !== window.KOTIK_V) reg.update();
    } catch (_) {}
  }
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (reloading) return; reloading = true; location.reload(); });
  addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").then(r => { reg = r; watch(r); check(); }).catch(() => {});
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
  setInterval(check, 30 * 60 * 1000);
  const st = document.createElement("style");
  st.textContent = ".kupd{position:fixed;left:12px;right:12px;top:calc(10px + env(safe-area-inset-top));z-index:9999;height:46px;border:0;border-style:solid;border-width:10px;border-image:url(d-plate.png) 30 fill/10px stretch;background:none;color:#fbe3b8;font:9px PS,monospace;cursor:pointer}";
  document.head.appendChild(st);
})();
