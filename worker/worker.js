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
      "access-control-allow-methods": "GET,POST,OPTIONS",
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
    if (req.method !== "POST" || (url.pathname !== "/ai" && url.pathname !== "/log")) return json({ error: "not_found" }, 404);
    if (!okOrigin) { console.log(JSON.stringify({ kind: "deny", origin, where })); return json({ error: "origin" }, 403); }
    // Кто пришёл: APP_TOKEN — Аника, FRIEND_TOKEN — подруга (у неё свой дневной лимит).
    const tk = req.headers.get("x-app-token") || "";
    const who = env.APP_TOKEN && tk === env.APP_TOKEN ? "anika" : env.FRIEND_TOKEN && tk === env.FRIEND_TOKEN ? "friend" : "";
    if (!who) { console.log(JSON.stringify({ kind: "bad_token", where })); return json({ error: "bad_token" }, 401); }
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
      const out = await run(provider, env, model, system, messages, maxTokens, task === "coach");
      const text = typeof out === "string" ? out : out.text;
      console.log(JSON.stringify({ kind: "ai", who, task, kb: Math.round(len / 1024), ms: Date.now() - t0, ok: !!text, info: typeof out === "string" ? "" : out.info, where }));
      if (!text) return json({ error: "empty", detail: typeof out === "string" ? "" : out.info }, 502);
      return json({ text });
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
