// Замена Claude-артефакта: те же вызовы sample(), но через свой сервер-посредник.
(function () {
  if (window.claude) return;
  var cfg = window.KOTIK || {};
  var api = function () { var u = String(cfg.api || "").replace(/\/$/, ""); return /ТВОЙ|^$/.test(u) ? "" : u; };
  var tok = function () { try { return localStorage.getItem("kotik_token") || ""; } catch (e) { return ""; } };
  function err(code) { var e = new Error(code); e.code = code; return e; }
  window.kotikToken = {
    has: function () { return !!tok() && !!api(); },
    set: function (v) { try { localStorage.setItem("kotik_token", String(v || "").trim()); } catch (e) {} },
  };
  // База продуктов на сервере: GET/POST/DELETE /food
  window.foodApi = async function (method, path, body) {
    if (!api()) throw err("no_api"); if (!tok()) throw err("no_token");
    var ctl = window.AbortController ? new AbortController() : null, tm = ctl && setTimeout(function () { ctl.abort(); }, 15000);
    try {
      var r = await fetch(api() + path, { method: method, headers: Object.assign({ "x-app-token": tok() }, body ? { "content-type": "application/json" } : {}), body: body ? JSON.stringify(body) : undefined, signal: ctl && ctl.signal });
      var j = {}; try { j = await r.json(); } catch (e) {}
      if (!r.ok) { var e = err(r.status === 401 || r.status === 403 ? "bad_token" : (j.error || ("http_" + r.status))); e.detail = j.detail; throw e; }
      return j;
    } catch (e) { if (e && e.name === "AbortError") throw err("timeout"); throw e; } finally { if (tm) clearTimeout(tm); }
  };
  window.aiErr = function (e) {
    var c = e && e.code;
    if (c === "no_api") return "ИИ пока не подключён. Выбери продукты из списка или найди штрихкод.";
    if (c === "no_token") return "Сначала введи код доступа во вкладке «Тренер».";
    if (c === "bad_token") return "Код доступа не подошёл. Введи заново во вкладке «Тренер».";
    if (c === "rate_limited") return "Лимит запросов, попробуй позже.";
    if (c === "timeout") return "Сервер не ответил за 90 секунд, связь слишком медленная.";
    if (e instanceof TypeError) return "Нет связи с сервером.";
    if (c) return "Ошибка сервера: " + c + (e.detail ? " — " + e.detail : "");
    return "Не получилось, попробуй ещё раз.";
  };
  // Журнал связи: последние 40 запросов хранятся на телефоне и отправляются на сервер, когда связь есть.
  var LK = "kotik_log";
  function logs() { try { return JSON.parse(localStorage.getItem(LK) || "[]"); } catch (e) { return []; } }
  function addLog(x) { var l = logs(); l.push(x); try { localStorage.setItem(LK, JSON.stringify(l.slice(-40))); } catch (e) {} }
  function net() { var c = navigator.connection || {}; return (c.type || "") + (c.effectiveType ? "/" + c.effectiveType : "") + (c.downlink ? " " + c.downlink + "Mb" : "") + (navigator.onLine ? "" : " offline"); }
  async function flush() {
    var l = logs(), todo = l.filter(function (x) { return !x.sent; });
    if (!todo.length || !api() || !tok()) return;
    try {
      var r = await fetch(api() + "/log", { method: "POST", headers: { "content-type": "application/json", "x-app-token": tok() }, body: JSON.stringify({ logs: todo }) });
      if (r.ok) { l.forEach(function (x) { x.sent = 1; }); localStorage.setItem(LK, JSON.stringify(l)); }
    } catch (e) {}
  }
  async function call(body) {
    if (!api()) throw err("no_api");
    if (!tok()) throw err("no_token");
    var raw = JSON.stringify(body), t0 = Date.now(), rec = { t: new Date().toISOString().slice(5, 19).replace("T", " "), task: body.task, kb: Math.round(raw.length / 1024), net: net() };
    var ctl = window.AbortController ? new AbortController() : null, tm = ctl && setTimeout(function () { ctl.abort(); }, 90000);
    try {
      var r = await fetch(api() + "/ai", { method: "POST", headers: { "content-type": "application/json", "x-app-token": tok() }, body: raw, signal: ctl && ctl.signal });
      rec.ms = Date.now() - t0; rec.st = r.status;
      if (r.status === 401) throw err("bad_token");
      if (r.status === 429) throw err("rate_limited");
      if (!r.ok) { var jj = {}; try { jj = await r.json(); } catch (e) {} var ee = err(jj.error || ("http_" + r.status)); ee.detail = String(jj.detail || "").slice(0, 160); throw ee; }
      var j = await r.json();
      rec.ok = 1; addLog(rec); flush();
      if (j.foods && window.addDbFoods) { try { window.addDbFoods(j.foods); } catch (e) {} }
      if (j.tools) rec.tools = j.tools;
      return j.text || "";
    } catch (e) {
      if (!rec.ok) { rec.ms = Date.now() - t0; rec.err = (e && e.name === "AbortError") ? "timeout 90s" : (e && (e.code || e.name)) + ": " + String(e && (e.detail || e.message) || "").slice(0, 120); addLog(rec); }
      if (e && e.name === "AbortError") throw err("timeout");
      throw e;
    } finally { if (tm) clearTimeout(tm); }
  }
  window.logCard = function () {
    if (!api()) return "";
    var l = logs().slice(-8).reverse();
    var esc = function (x) { return String(x).replace(/</g, "&lt;"); };
    var pl = function (n, a, b, c) { return n % 10 === 1 && n % 100 !== 11 ? a : [2, 3, 4].indexOf(n % 10) >= 0 && [12, 13, 14].indexOf(n % 100) < 0 ? b : c; };
    var why = function (x) { var e = String(x.err || x.st || ""); return /403|forbidden|not allowed/i.test(e) ? "сервер отказал (403)" : /timeout/i.test(e) ? "долго не отвечал" : /rate/i.test(e) ? "лимит запросов" : /fetch|network|failed/i.test(e) ? "нет связи" : e.slice(0, 40); };
    var TN = { text: "текст", coach: "тренер", vision: "фото еды" };
    var row = function (x) { return '<div class="lgr' + (x.ok ? "" : " bad") + '"><span>' + x.t.slice(6, 11) + '</span><b>' + (TN[x.task] || x.task) + '</b><em>' + (x.ok ? (x.ms != null ? (x.ms / 1000).toFixed(1) + " с" : "ок") : "ошибка") + '</em>' + (x.ok ? "" : '<small>' + esc(why(x)) + '</small>') + '<small>' + x.kb + " КБ · " + esc(x.net || "?") + (x.sent ? "" : " · не отправлено") + '</small></div>'; };
    var bad = l.filter(function (x) { return !x.ok; }).length;
    return '<section class="dpn lgc"><h3><img src="di-chart.webp" alt=""><span>Журнал связи</span><small>' + (l.length ? (bad ? bad + " " + pl(bad, "ошибка", "ошибки", "ошибок") : "всё ок") : "") + '</small></h3>' +
      (l.length ? '<details class="lgd"><summary>Последние ' + l.length + " " + pl(l.length, "запрос", "запроса", "запросов") + '</summary>' + l.map(row).join("") + '</details>' : '<p class="xfp">Пока пусто.</p>') +
      '<p id="lgmsg" class="xfp"></p><div class="lgb"><button class="dbtn soft" data-lg="ping">Проверить связь</button><button class="dbtn soft" data-lg="send">Отправить</button><button class="dbtn soft" data-lg="copy">Копировать</button><button class="dbtn soft" data-lg="tok">Сменить код</button></div></section>';
  };
  document.addEventListener("click", async function (e) {
    var b = e.target.closest && e.target.closest("[data-lg]"); if (!b) return;
    var m = document.getElementById("lgmsg"), say = function (t) { if (m) m.textContent = t; };
    var k = b.getAttribute("data-lg");
    if (k === "tok") { window.kotikToken.set(""); try { tab = "coach"; } catch (x) {} if (window.render) window.render(); return; }
    if (k === "copy") { var t = JSON.stringify(logs(), null, 1); try { await navigator.clipboard.writeText(t); say("Скопировано, вставь в чат с Claude."); } catch (x) { say(t); } }
    if (k === "send") { say("Отправляю…"); await flush(); say(logs().some(function (x) { return !x.sent; }) ? "Не дошло: сервер недоступен из этой сети." : "Отправлено."); if (window.render) window.render(); }
    if (k === "ping") {
      say("Проверяю…"); var t0 = Date.now(), small = "?", big = "?";
      try { var r1 = await fetch(api() + "/ping?" + t0, { cache: "no-store" }); small = r1.ok ? "ок " + (Date.now() - t0) + " мс" : "ошибка " + r1.status; } catch (x) { small = "нет связи (" + x.name + ")"; }
      var t1 = Date.now();
      try { var r2 = await fetch(api() + "/ping", { method: "POST", body: new Blob([new Uint8Array(400 * 1024)]) }); big = r2.ok ? "ок " + ((Date.now() - t1) / 1000).toFixed(1) + " с" : "ошибка " + r2.status; } catch (x) { big = "нет связи (" + x.name + ")"; }
      addLog({ t: new Date().toISOString().slice(5, 19).replace("T", " "), task: "ping", kb: 400, ms: Date.now() - t0, ok: /^ок/.test(small) && /^ок/.test(big) ? 1 : 0, err: "малый: " + small + "; 400 КБ: " + big, net: net() });
      say("Малый запрос: " + small + ". Отправка 400 КБ: " + big + "."); flush();
    }
  });
  function b64(blob) {
    return new Promise(function (ok, no) { var f = new FileReader(); f.onload = function () { ok(String(f.result).split(",")[1]); }; f.onerror = no; f.readAsDataURL(blob); });
  }
  var sample = async function (messages, opts) {
    var home = []; try { home = window.kotikHome ? window.kotikHome() : []; } catch (e) {}
    var text = await call({ task: "coach", messages: messages, tools: true, home: home });
    if (opts && opts.onText) { try { opts.onText({ text: text }); } catch (e) {} }
    return { text: text };
  };
  function tryParse(t) {
    t = String(t || "").replace(/```(?:json)?/gi, "");
    var a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a < 0) return null;
    var c = b > a ? t.slice(a, b + 1) : t.slice(a);
    var tries = [c, c.replace(/,\s*([}\]])/g, "$1")];
    var s2 = t.slice(a), cuts = 0;
    for (var pos = s2.length - 1; pos > 0 && cuts < 25; pos--) {
      if (s2[pos] !== "}" && s2[pos] !== "]") continue; cuts++;
      var part = s2.slice(0, pos + 1), st = [], inS = false, esc = false;
      for (var i = 0; i < part.length; i++) { var ch = part[i]; if (esc) { esc = false; continue; } if (ch === "\\") { esc = true; continue; } if (ch === '"') { inS = !inS; continue; } if (inS) continue; if (ch === "{" || ch === "[") st.push(ch); else if (ch === "}" || ch === "]") st.pop(); }
      if (inS) continue;
      tries.push(part + st.reverse().map(function (x) { return x === "{" ? "}" : "]"; }).join(""));
    }
    for (var k = 0; k < tries.length; k++) { try { return JSON.parse(tries[k]); } catch (e) {} }
    return null;
  }
  sample.json = async function (prompt, opts) {
    var blobs = (opts && opts.images) || [];
    var imgs = await Promise.all(blobs.map(async function (b) { return { type: "image", source: { type: "base64", media_type: b.type || "image/jpeg", data: await b64(b) } }; }));
    var p2 = prompt + " Ответь строго валидным JSON без markdown и комментариев, коротко.";
    var text = await call({ task: imgs.length ? "vision" : "text", messages: [{ role: "user", content: imgs.concat([{ type: "text", text: p2 }]) }] });
    var j = tryParse(text);
    if (!j) {
      var t2 = await call({ task: "text", messages: [{ role: "user", content: "Исправь в валидный JSON, верни только JSON:\n" + String(text).slice(0, 6000) }] });
      j = tryParse(t2);
    }
    if (!j) { var e = err("bad_json"); e.detail = text ? String(text).slice(0, 120) : "пустой ответ"; throw e; }
    return j;
  };
  sample.limits = async function () { return { images: { maxCount: 4 } }; };
  window.claude = { use: async function (n) { return n === "sample" ? sample : null; } };

  window.tokenCard = function () {
    if (!api()) return '<div class="card"><h2>Тренер</h2><p>ИИ-тренер пока не подключён. Остальное приложение работает: вылазки, меню, штрихкоды, подсчёт КБЖУ.</p></div>';
    return '<div class="card"><h2>Тренер</h2><p>Введи код доступа, который ты задала на сервере. Он сохранится на этом телефоне.</p>' +
      '<p class="row"><input id="tok" type="password" autocomplete="off" placeholder="код доступа" style="flex:1"></p>' +
      '<button class="p" data-a="settok">Сохранить</button></div>';
  };
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest('[data-a="settok"]');
    if (!b) return;
    var i = document.getElementById("tok");
    if (i && i.value.trim()) { window.kotikToken.set(i.value); if (window.render) window.render(); }
  });
})();
