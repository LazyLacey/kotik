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
  window.aiErr = function (e) {
    var c = e && e.code;
    if (c === "no_api") return "ИИ пока не подключён. Выбери продукты из списка или найди штрихкод.";
    if (c === "no_token") return "Сначала введи код доступа во вкладке «Тренер».";
    if (c === "bad_token") return "Код доступа не подошёл. Введи заново во вкладке «Тренер».";
    if (c === "rate_limited") return "Лимит запросов, попробуй позже.";
    if (e instanceof TypeError) return "Нет связи с сервером. Проверь интернет.";
    if (c) return "Ошибка сервера: " + c + (e.detail ? " — " + e.detail : "");
    return "Не получилось, попробуй ещё раз.";
  };
  async function call(body) {
    if (!api()) throw err("no_api");
    if (!tok()) throw err("no_token");
    var r = await fetch(api() + "/ai", { method: "POST", headers: { "content-type": "application/json", "x-app-token": tok() }, body: JSON.stringify(body) });
    if (r.status === 401) throw err("bad_token");
    if (r.status === 429) throw err("rate_limited");
    if (!r.ok) { var jj = {}; try { jj = await r.json(); } catch (e) {} var ee = err(jj.error || ("http_" + r.status)); ee.detail = String(jj.detail || "").slice(0, 160); throw ee; }
    var j = await r.json();
    return j.text || "";
  }
  function b64(blob) {
    return new Promise(function (ok, no) { var f = new FileReader(); f.onload = function () { ok(String(f.result).split(",")[1]); }; f.onerror = no; f.readAsDataURL(blob); });
  }
  var sample = async function (messages, opts) {
    var text = await call({ task: "coach", messages: messages });
    if (opts && opts.onText) { try { opts.onText({ text: text }); } catch (e) {} }
    return { text: text };
  };
  sample.json = async function (prompt, opts) {
    var blobs = (opts && opts.images) || [];
    var imgs = await Promise.all(blobs.map(async function (b) { return { type: "image", source: { type: "base64", media_type: b.type || "image/jpeg", data: await b64(b) } }; }));
    var text = await call({ task: imgs.length ? "vision" : "text", messages: [{ role: "user", content: imgs.concat([{ type: "text", text: prompt }]) }] });
    var m = text.match(/\{[\s\S]*\}/);
    if (!m) throw err("bad_json");
    return JSON.parse(m[0]);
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
