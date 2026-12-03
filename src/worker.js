// One Worker: password-protects the whole site, serves the page from /public,
// and handles /api/log (saves and reads stock counts and giveaways in D1).
// Needs: D1 binding "DB" (set in wrangler.jsonc) and secret TEAM_PASSWORD.

const SCHEMA =
  "CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, type TEXT NOT NULL, slot TEXT, who TEXT, product TEXT NOT NULL, qty INTEGER NOT NULL, note TEXT)";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

async function same(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}

// Optional: email a summary of each stock check via Resend. Does nothing unless
// the secrets RESEND_API_KEY and EMAIL_TO are set. Never blocks saving the count.
async function emailStock(env, b, ts, prev) {
  try {
    const when = new Date(ts).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });
    const lines = Object.entries(b.items).map(([p, q]) => {
      const was = prev[p];
      const diff = was === undefined ? "" : ` (${q - was >= 0 ? "+" : ""}${q - was} since last count)`;
      return `${p}: ${q}${diff}`;
    });
    const label = b.slot ? `${b.slot} count` : "Stock check";
    const text = `${label} at ${when}\nLogged by: ${b.who || "unknown"}\n\n${lines.join("\n")}` + (b.note ? `\n\nNote: ${b.note}` : "");
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: env.EMAIL_FROM || "Stock Counter <onboarding@resend.dev>",
        to: env.EMAIL_TO.split(",").map(x => x.trim()).filter(Boolean),
        subject: `${label} ${when}`,
        text,
      }),
    });
  } catch {}
}

async function handleLog(request, env, ctx) {
  await env.DB.prepare(SCHEMA).run(); // creates the table on first use

  if (request.method === "GET") {
    const since = Date.now() - 14 * 24 * 3600 * 1000;
    const { results } = await env.DB
      .prepare("SELECT ts, type, slot, who, product, qty, note FROM logs WHERE ts > ? ORDER BY ts DESC LIMIT 3000")
      .bind(since)
      .all();
    return json(results);
  }

  if (request.method === "POST") {
    let b;
    try { b = await request.json(); } catch { return json({ error: "Bad request" }, 400); }
    if (!["stock", "given"].includes(b.type) || !b.items || typeof b.items !== "object") {
      return json({ error: "Bad request" }, 400);
    }
    const ts = Date.now();
    const wantEmail = b.type === "stock" && env.RESEND_API_KEY && env.EMAIL_TO;
    const prev = {};
    if (wantEmail) {
      const r = await env.DB.prepare("SELECT product, qty FROM logs WHERE type='stock' AND ts=(SELECT MAX(ts) FROM logs WHERE type='stock')").all();
      for (const x of r.results || []) prev[x.product] = x.qty;
    }
    const stmt = env.DB.prepare("INSERT INTO logs (ts, type, slot, who, product, qty, note) VALUES (?,?,?,?,?,?,?)");
    const rows = Object.entries(b.items)
      .filter(([, q]) => q !== "" && q !== null && Number.isFinite(+q) && +q >= 0)
      .map(([p, q]) =>
        stmt.bind(ts, b.type, String(b.slot || "").slice(0, 20), String(b.who || "").slice(0, 40),
                  p.slice(0, 120), Math.round(+q), String(b.note || "").slice(0, 200)));
    if (!rows.length) return json({ error: "Nothing to save" }, 400);
    await env.DB.batch(rows);
    if (wantEmail) {
      const items = {};
      for (const [p, q] of Object.entries(b.items)) if (q !== "" && q !== null && Number.isFinite(+q) && +q >= 0) items[p] = Math.round(+q);
      ctx.waitUntil(emailStock(env, { ...b, items }, ts, prev));
    }
    return json({ ok: true });
  }

  return json({ error: "Method not allowed" }, 405);
}

export default {
  async fetch(request, env, ctx) {
    if (!env.TEAM_PASSWORD) {
      return new Response("Not set up yet: add the TEAM_PASSWORD secret in Cloudflare.", { status: 500 });
    }
    const h = request.headers.get("authorization") || "";
    let ok = false;
    if (h.startsWith("Basic ")) {
      try {
        const given = atob(h.slice(6)).split(":").slice(1).join(":");
        ok = await same(given, env.TEAM_PASSWORD);
      } catch {}
    }
    if (!ok) {
      return new Response("Password required", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="Sampling Tracker", charset="UTF-8"', "cache-control": "no-store" },
      });
    }
    if (new URL(request.url).pathname === "/api/log") return handleLog(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
};
