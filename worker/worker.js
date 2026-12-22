// Сервер-посредник: прячет ключ нейросети от приложения.
// Настройки (Variables/Secrets в Cloudflare):
//   APP_TOKEN        секрет: код доступа, который ты вводишь в приложении
//   PROVIDER         anthropic | openai | gemini | openrouter  (по умолчанию anthropic)
//   API_KEY          секрет: ключ выбранной нейросети
//   MODEL_COACH      модель для чата тренера
//   MODEL_VISION     модель для фото и этикеток (должна уметь читать картинки)
//   ALLOWED_ORIGINS  через запятую: https://ТВОЙ_НИК.github.io,https://localhost
//   FRIEND_TOKEN     секрет: код доступа подруги
//   FRIEND_LIMIT     необязательно: её максимум запросов в сутки (по умолчанию 40)
//   DAILY_LIMIT      необязательно: твой максимум запросов в сутки (0 — без лимита)
const DEFAULT_MODELS = {
  anthropic: { coach: "claude-sonnet-5-5", vision: "claude-haiku-5-5" },
};
const COACH_SYSTEM = "Ты дружелюбный тренер по домашним тренировкам и питанию для игры про котика. Отвечай по-русски, коротко и конкретно, без морализаторства. Ты не врач: при болях и симптомах советуй обратиться к специалисту.";

export default {
  async fetch(req, env) {
    const origin = req.headers.get("origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const okOrigin = !allowed.length || allowed.includes(origin);
    const cors = {
      "access-control-allow-origin": okOrigin ? (origin || "*") : "null",
      "access-control-allow-headers": "content-type,x-app-token",
      "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
      "vary": "origin",
    };
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, "content-type": "application/json" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    const cf = req.cf || {};
    const where = (cf.country || "?") + " " + (cf.asOrganization || "?") + " via " + (cf.colo || "?");
    // Проверка связи: GET — маленький ответ, POST — принимает тело и говорит, сколько дошло.
    if (url.pathname === "/ping") {
      let got = 0;
      if (req.method === "POST") { try { got = (await req.arrayBuffer()).byteLength; } catch (e) { got = -1; } }
      console.log(JSON.stringify({ kind: "ping", method: req.method, got, where }));
      return json({ ok: true, got, where });
    }
    const isFood = url.pathname === "/food" || url.pathname.startsWith("/food/");
    if (!isFood && (req.method !== "POST" || (url.pathname !== "/ai" && url.pathname !== "/log"))) return json({ error: "not_found" }, 404);
    if (!okOrigin) { console.log(JSON.stringify({ kind: "deny", origin, where })); return json({ error: "origin" }, 403); }
    // Кто пришёл: APP_TOKEN — Аника, FRIEND_TOKEN — подруга (у неё свой дневной лимит).
    const tk = req.headers.get("x-app-token") || "";
    const who = env.APP_TOKEN && tk === env.APP_TOKEN ? "anika" : env.FRIEND_TOKEN && tk === env.FRIEND_TOKEN ? "friend" : "";
    if (!who) { console.log(JSON.stringify({ kind: "bad_token", where })); return json({ error: "bad_token" }, 401); }
    if (isFood) {
      if (!env.DB) return json({ error: "no_db" }, 503);
      try { return json(await foodApi(env, who, req, url)); }
      catch (e) { const st = e && e.status || 500; return json({ error: e && e.code || "db", detail: String(e && e.message || e).slice(0, 200) }, st); }
    }
    if (url.pathname === "/log") {
      let b = {}; try { b = await req.json(); } catch (e) {}
      (Array.isArray(b.logs) ? b.logs.slice(-40) : []).forEach(x => console.log(JSON.stringify({ kind: "phone", who, ...x, where })));
      return json({ ok: true });
    }
    const t0 = Date.now();

    const len = Number(req.headers.get("content-length") || 0);
    if (len > 8_000_000) return json({ error: "too_big" }, 413);
    let body;
    try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
    const task = body.task === "coach" ? "coach" : body.task === "vision" ? "vision" : "text";
    const messages = Array.isArray(body.messages) ? body.messages.slice(-40) : [];
    if (!messages.length) return json({ error: "empty" }, 400);

    const limit = who === "friend" ? Number(env.FRIEND_LIMIT || 40) : Number(env.DAILY_LIMIT || 0);
    if (env.KV && limit > 0) {
      const key = "d:" + who + ":" + new Date().toISOString().slice(0, 10);
      const n = Number(await env.KV.get(key)) || 0;
      if (n >= limit) { console.log(JSON.stringify({ kind: "limit", who, n, where })); return json({ error: "rate_limited" }, 429); }
      await env.KV.put(key, String(n + 1), { expirationTtl: 172800 });
    }

    const provider = (env.PROVIDER || "anthropic").toLowerCase();
    const def = DEFAULT_MODELS[provider] || {};
    const model = task === "coach" ? (env.MODEL_COACH || def.coach) : (env.MODEL_VISION || def.vision);
    if (!model) return json({ error: "no_model" }, 500);
    const system = task === "coach" ? COACH_SYSTEM : "Отвечай только тем, о чём просят. Если просят JSON, верни один JSON без пояснений и без markdown.";
    const maxTokens = task === "coach" ? 2000 : 4000;

    try {
      const useTools = task === "coach" && body.tools && env.DB && provider === "anthropic";
      const out = useTools
        ? await runTools(env, who, model, system + FOOD_SYSTEM, messages, maxTokens, Array.isArray(body.home) ? body.home.slice(0, 60).map(String) : [])
        : await run(provider, env, model, system, messages, maxTokens, task === "coach");
      const text = typeof out === "string" ? out : out.text;
      console.log(JSON.stringify({ kind: "ai", who, task, kb: Math.round(len / 1024), ms: Date.now() - t0, ok: !!text, info: typeof out === "string" ? "" : out.info, where }));
      if (!text) return json({ error: "empty", detail: typeof out === "string" ? "" : out.info }, 502);
      return json(out && out.foods ? { text, foods: out.foods, tools: out.calls } : { text });
    } catch (e) {
      const st = e && e.status === 429 ? 429 : 502;
      console.log(JSON.stringify({ kind: "ai_error", who, task, kb: Math.round(len / 1024), ms: Date.now() - t0, err: String(e && e.message || e).slice(0, 300), where }));
      return json({ error: st === 429 ? "rate_limited" : "upstream", detail: String(e && e.message || e).slice(0, 300) }, st);
    }
  },
};

const parts = c => typeof c === "string" ? [{ type: "text", text: c }] : (Array.isArray(c) ? c : []);

async function post(url, headers, payload) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const t = await r.text();
  if (!r.ok) { const e = new Error(r.status + " " + t); e.status = r.status; throw e; }
  return JSON.parse(t);
}

async function run(provider, env, model, system, messages, maxTokens, cache) {
  if (provider === "anthropic") {
    const j = await post("https://api.anthropic.com/v1/messages", { "x-api-key": env.API_KEY, "anthropic-version": "2023-06-01" }, {
      model, max_tokens: maxTokens, system,
      messages: messages.map((m, i) => {
        const c = parts(m.content).map(p => ({ ...p }));
        // Кэш для чата тренера: начало разговора (данные + история) переиспользуется 5 минут за 10% цены.
        if (cache && i === messages.length - 1 && c.length) c[c.length - 1].cache_control = { type: "ephemeral" };
        return { role: m.role, content: c };
      }),
    });
    const text = (j.content || []).filter(b => b.type === "text").map(b => b.text).join("");
    return { text, info: "stop=" + j.stop_reason + " blocks=" + (j.content || []).map(b => b.type).join("+") + " out=" + (j.usage && j.usage.output_tokens) + " cache=" + (j.usage && j.usage.cache_read_input_tokens) };
  }
  if (provider === "openai" || provider === "openrouter") {
    const base = provider === "openai" ? "https://api.openai.com/v1" : "https://openrouter.ai/api/v1";
    const j = await post(base + "/chat/completions", { authorization: "Bearer " + env.API_KEY }, {
      model, max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, ...messages.map(m => ({
        role: m.role,
        content: parts(m.content).map(p => p.type === "image"
          ? { type: "image_url", image_url: { url: "data:" + p.source.media_type + ";base64," + p.source.data } }
          : { type: "text", text: p.text }),
      }))],
    });
    return j.choices?.[0]?.message?.content || "";
  }
  if (provider === "gemini") {
    const j = await post("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", { "x-goog-api-key": env.API_KEY }, {
      systemInstruction: { parts: [{ text: system }] },
      generationConfig: { maxOutputTokens: maxTokens },
      contents: messages.map(m => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: parts(m.content).map(p => p.type === "image"
          ? { inline_data: { mime_type: p.source.media_type, data: p.source.data } }
          : { text: p.text }),
      })),
    });
    return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
  }
  throw new Error("unknown provider " + provider);
}


// ===== База продуктов (D1) =====
const FOOD_SYSTEM = " У тебя есть база продуктов и блюд пользователя и сетей (Шоколадница, Пельмения, Вкусно — и точка, Теремок, Хлебник, Буханка, Глобус, Озон и др.) — инструменты search_food и get_food. Для любой еды в маркерах ЕДА и РЕЦЕПТ сначала ищи её в базе и пиши позицию как {\"id\":\"…\",\"units\":1} (units — сколько единиц из поля unit; можно дробно, например 1.5 упаковки или 0.5 порции). Блюдо из кафе или готовую еду из магазина ищи целиком по названию и сети и бери как одну позицию; на ингредиенты раскладывай только домашнюю готовку. Если в базе ничего подходящего нет — дай позицию по-старому через ref/grams или per100 и скажи в тексте, что цифры примерные; если это конкретное блюдо сети или продукт с упаковки, предложи добавить его в базу маркером ПРОДУКТ. Выбирая, смотри на калории и белок на единицу и на остаток пользователя на сегодня; можно искать с max_kcal, min_protein и sort=protein. Не выдумывай id — только те, что вернул инструмент.";

const TOOLS = [
  { name: "search_food", description: "Поиск в базе продуктов и блюд. Возвращает до 15 позиций: id, название, сеть, единица (unit), КБЖУ на одну единицу.", input_schema: { type: "object", properties: {
    query: { type: "string", description: "Слова из названия, например «цезарь креветк» или «творог 5%»" },
    brand: { type: "string", description: "Сеть или магазин: Шоколадница, Пельмения, Глобус…" },
    kind: { type: "string", enum: ["dish", "product"] },
    type: { type: "string", description: "Тип: meat, fish, egg, cheese, grain, pasta, soup, greens, fruit, bread, sweet, drink, coffee, nuts, …" },
    max_kcal: { type: "number", description: "Не больше стольких ккал на единицу" },
    min_protein: { type: "number", description: "Не меньше стольких г белка на единицу" },
    home_only: { type: "boolean", description: "Только то, что сейчас дома (холодильник пользователя)" },
    sort: { type: "string", enum: ["relevance", "protein", "kcal"] },
  } } },
  { name: "get_food", description: "Одна позиция базы по id.", input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
];

const norm = s => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9%.,]+/g, " ").trim();
const stem = w => w.length > 6 ? w.slice(0, -2) : w.length > 4 ? w.slice(0, -1) : w;
const pub = r => r && ({ id: r.id, name: r.name, brand: r.brand || undefined, kind: r.kind, unit: r.unit, grams: r.grams ?? undefined, kcal: r.kcal, p: r.p, f: r.f, c: r.c, fi: r.fi ?? undefined, type: r.type, step: r.step, own: r.owner !== "shared" ? 1 : undefined, note: r.note || undefined });

async function foodSearch(env, who, o) {
  const where = ["(owner = 'shared' OR owner = ?)", "hidden = 0", "id NOT IN (SELECT base FROM food WHERE owner = ? AND base IS NOT NULL)"];
  const args = [who, who];
  const words = norm(o.query).split(" ").filter(w => w.length > 1).slice(0, 6);
  words.forEach(w => { where.push("sname LIKE ?"); args.push("%" + stem(w) + "%"); });
  if (o.brand) { where.push("sname LIKE ?"); args.push("%" + stem(norm(o.brand)) + "%"); }
  if (o.kind === "dish" || o.kind === "product") { where.push("kind = ?"); args.push(o.kind); }
  if (o.type) { where.push("type = ?"); args.push(String(o.type)); }
  if (o.types) { const ts = String(o.types).split(",").filter(Boolean).slice(0, 20); if (ts.length) { where.push("type IN (" + ts.map(() => "?").join(",") + ")"); ts.forEach(t => args.push(t)); } }
  if (Number(o.max_kcal) > 0) { where.push("kcal <= ?"); args.push(Number(o.max_kcal)); }
  if (Number(o.min_protein) > 0) { where.push("p >= ?"); args.push(Number(o.min_protein)); }
  if (o.home_only) {
    const hs = (o.home || []).map(h => stem(norm(h).split(" ")[0] || "")).filter(h => h.length > 1).slice(0, 40);
    if (!hs.length) return [];
    where.push("(" + hs.map(() => "sname LIKE ?").join(" OR ") + ")"); hs.forEach(h => args.push("%" + h + "%"));
  }
  if (o.barcode) { where.push("barcode = ?"); args.push(String(o.barcode).replace(/\D/g, "").slice(0, 20)); }
  if (Array.isArray(o.ids) && o.ids.length) { where.push("id IN (" + o.ids.map(() => "?").join(",") + ")"); o.ids.forEach(i => args.push(String(i))); }
  const order = o.sort === "protein" ? "(p * 1.0 / MAX(kcal, 1)) DESC" : o.sort === "kcal" ? "kcal ASC" : "(owner = 'shared') ASC, uses DESC, fav DESC, LENGTH(name) ASC";
  const lim = Math.max(1, Math.min(Number(o.limit) || 15, 50));
  const r = await env.DB.prepare("SELECT * FROM food WHERE " + where.join(" AND ") + " ORDER BY " + order + " LIMIT " + lim).bind(...args).all();
  return (r.results || []).map(pub);
}

async function foodGet(env, who, id) {
  const own = await env.DB.prepare("SELECT * FROM food WHERE owner = ? AND (id = ? OR base = ?) LIMIT 1").bind(who, id, id).first();
  if (own) return pub(own);
  return pub(await env.DB.prepare("SELECT * FROM food WHERE id = ? AND owner = 'shared'").bind(id).first());
}

const bad = (code, status = 400) => { const e = new Error(code); e.code = code; e.status = status; return e; };
const numOrNull = v => v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) / 100 : (() => { throw bad("bad_number"); })());

async function foodApi(env, who, req, url) {
  const id = decodeURIComponent(url.pathname.slice(6) || "");
  if (req.method === "GET" && !id) {
    const g = k => url.searchParams.get(k);
    return { items: await foodSearch(env, who, { query: g("q"), brand: g("brand"), kind: g("kind"), type: g("type"), types: g("types"), max_kcal: g("max_kcal"), min_protein: g("min_p"), sort: g("sort"), limit: g("limit"), barcode: g("barcode"), ids: g("ids") ? g("ids").split(",").slice(0, 50) : null }) };
  }
  if (req.method === "GET") { const r = await foodGet(env, who, id); if (!r) throw bad("not_found", 404); return { item: r }; }
  if (req.method === "DELETE") {
    const r = await env.DB.prepare("DELETE FROM food WHERE owner = ? AND (id = ? OR base = ?)").bind(who, id, id).run();
    return { ok: true, deleted: r.meta && r.meta.changes || 0 };
  }
  if (req.method === "POST") {
    let b = {}; try { b = await req.json(); } catch (e) { throw bad("bad_json"); }
    const name = String(b.name || "").trim().slice(0, 120);
    if (!name) throw bad("no_name");
    const kcal = numOrNull(b.kcal); if (kcal === null && !b.hidden) throw bad("no_kcal");

    let rid = String(b.id || "");
    let base = b.base ? String(b.base) : null;
    if (rid) {
      const ex = await env.DB.prepare("SELECT owner, base FROM food WHERE id = ?").bind(rid).first();
      if (ex && ex.owner === "shared") { base = rid; rid = ""; }          // правка общей записи = своя копия поверх неё
      else if (ex && ex.owner !== who) throw bad("forbidden", 403);
      else if (ex) base = ex.base;
    }
    if (base && !rid) { const mine = await env.DB.prepare("SELECT id FROM food WHERE owner = ? AND base = ?").bind(who, base).first(); if (mine) rid = mine.id; }
    if (!rid) rid = "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const bs = base ? await env.DB.prepare("SELECT * FROM food WHERE id = ? AND owner = 'shared'").bind(base).first() : null;
    if (bs) for (const k of ["kind", "unit", "grams", "step", "p", "f", "c", "fi", "type", "barcode", "brand"]) if (b[k] === undefined || b[k] === null || b[k] === "") b[k] = bs[k];
    const brand = b.brand ? String(b.brand).trim().slice(0, 60) : null;
    const kind = b.kind === "dish" ? "dish" : "product";
    const unit = String(b.unit || "100 г").slice(0, 60);
    const gm = unit.match(/(\d+(?:[.,]\d+)?)\s*(г|мл)/);
    const row = [rid, who, base, name, brand, kind, unit, numOrNull(b.grams) ?? (gm ? Number(gm[1].replace(",", ".")) : null), numOrNull(b.step) ?? 1,
      kcal, numOrNull(b.p), numOrNull(b.f), numOrNull(b.c), numOrNull(b.fi), b.type ? String(b.type).slice(0, 20) : null,
      ["manual", "photo", "barcode", "off", "web", "coach"].includes(b.src) ? b.src : "manual", b.barcode ? String(b.barcode).slice(0, 20) : null,
      b.fav ? 1 : 0, b.hidden ? 1 : 0, b.note ? String(b.note).slice(0, 300) : null, norm(name + " " + (brand || "")), Math.floor(Date.now() / 1000)];
    await env.DB.prepare("INSERT OR REPLACE INTO food(id,owner,base,name,brand,kind,unit,grams,step,kcal,p,f,c,fi,type,src,barcode,fav,hidden,note,sname,updated) VALUES(" + row.map(() => "?").join(",") + ")").bind(...row).run();
    return { item: await foodGet(env, who, rid) };
  }
  throw bad("method", 405);
}

// Чат тренера с инструментами: модель сама ищет в базе, сервер выполняет поиск и отдаёт результаты, до 6 шагов.
async function runTools(env, who, model, system, messages, maxTokens, home) {
  const seen = {}; let calls = 0; let info = "";
  const msgs = messages.map((m, i) => {
    const c = parts(m.content).map(p => ({ ...p }));
    if (i === messages.length - 1 && c.length) c[c.length - 1].cache_control = { type: "ephemeral" };
    return { role: m.role, content: c };
  });
  for (let step = 0; step < 6; step++) {
    const j = await post((env.API_BASE || "https://api.anthropic.com") + "/v1/messages", { "x-api-key": env.API_KEY, "anthropic-version": "2023-06-01" }, {
      model, max_tokens: maxTokens, system, tools: step < 5 ? TOOLS : undefined, messages: msgs,
    });
    info = "stop=" + j.stop_reason + " out=" + (j.usage && j.usage.output_tokens) + " cache=" + (j.usage && j.usage.cache_read_input_tokens);
    const uses = (j.content || []).filter(b => b.type === "tool_use");
    if (j.stop_reason !== "tool_use" || !uses.length) {
      const text = (j.content || []).filter(b => b.type === "text").map(b => b.text).join("");
      const ids = [...text.matchAll(/"id"\s*:\s*"([^"]{1,40})"/g)].map(m => m[1]);
      const foods = {};
      for (const id of ids) { if (seen[id]) foods[id] = seen[id]; else { const r = await foodGet(env, who, id); if (r) foods[id] = r; } }
      return { text, foods, calls, info: info + " tools=" + calls };
    }
    msgs.push({ role: "assistant", content: j.content });
    const results = [];
    for (const u of uses) {
      calls++;
      let out;
      try {
        if (u.name === "search_food") out = await foodSearch(env, who, { ...(u.input || {}), home, limit: 15 });
        else if (u.name === "get_food") out = await foodGet(env, who, String(u.input && u.input.id || ""));
        else out = { error: "unknown tool" };
      } catch (e) { out = { error: String(e && e.message || e).slice(0, 200) }; }
      (Array.isArray(out) ? out : out && out.id ? [out] : []).forEach(r => { seen[r.id] = r; });
      console.log(JSON.stringify({ kind: "tool", who, name: u.name, input: u.input, n: Array.isArray(out) ? out.length : out ? 1 : 0 }));
      results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(Array.isArray(out) && !out.length ? { found: 0, hint: "Ничего не найдено — попробуй другие слова, без сети или короче" } : out) });
    }
    msgs.push({ role: "user", content: results });
  }
  return { text: "", foods: {}, calls, info: info + " tools=" + calls + " (limit)" };
}
