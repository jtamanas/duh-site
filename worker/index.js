// duhsketchcomedy.com Worker.
// Everything is the static site (served from the repo by the ASSETS binding) except:
//   /f/<code>        flyer short links: count the scan, then redirect (see flyers.json)
//   /stats/<key>     private scan stats page (key is checked against its SHA-256 below)
//   /api/flyers/...  JSON behind the stats page
// Scans live in one SQLite-backed Durable Object (FlyerScans). No IPs are stored:
// only a daily-rotating hash so repeat scans by the same phone can be told apart.

import { DurableObject } from "cloudflare:workers";
import flyers from "../flyers.json";
import showsFile from "../shows.json";

// SHA-256 of the stats key. The key itself is not in this public repo.
const STATS_KEY_SHA256 = "1cb42e762cac5cf3f406e5957c0b9e6a4d06325504a9fee9c65219a1d1af7a00";

// Link previews, crawlers, scripts and scanners that fetch a URL without a person behind it.
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|facebot|whatsapp|telegram|discord|slack|twitter|linkedin|embedly|skype|pinterest|vkshare|snapchat|redditbot|bitly|curl|wget|python|httpclient|http-client|go-http|java\/|okhttp|axios|node-fetch|undici|headless|lighthouse|pagespeed|monitor|uptime|validator|google-read|googleother|feedfetcher|mediapartners|apis-google|adsbot|mail\.ru|yandex|baidu|petal|bytespider|gptbot|claude|anthropic|perplexity|ccbot|amazonbot|applebot/i;

const TEST_CODE = "TEST";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    const flyer = path.match(/^\/f\/([A-Za-z0-9-]{1,12})\/?$/);
    if (flyer) return flyerScan(request, env, ctx, url, flyer[1].toUpperCase());

    const stats = path.match(/^\/stats\/([A-Za-z0-9_-]{8,64})\/?$/);
    if (stats) {
      if (!(await keyOk(stats[1]))) return notFound(request, env);
      return new Response(STATS_HTML, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" },
      });
    }

    if (path.startsWith("/api/flyers/")) return api(request, env, url);

    return env.ASSETS.fetch(request);
  },
};

// ── flyer links ────────────────────────────────────────────────────
function knownCode(code) {
  if (code === TEST_CODE) return true;
  const m = code.match(/^([A-Z])(\d{1,3})$/);
  if (!m || !flyers.designs[m[1]]) return false;
  const n = Number(m[2]);
  return n >= 1 && n <= Number(flyers.per_design || 0) && String(n) === m[2];
}

function nyToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

// A show counts as over 3 hours after it starts (New York time); same rule as the site.
function showOver(date, time){
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  const today = `${p.year}-${p.month}-${p.day}`;
  if (date !== today) return date < today;
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m/i.exec(time || "");
  if (!m) return false;
  const start = (Number(m[1]) % 12 + (m[3].toLowerCase()==="p" ? 12 : 0)) * 60 + Number(m[2] || 0);
  return Number(p.hour) * 60 + Number(p.minute) > start + 180;
}

/* Same as showId() in index.html and show_id() in scripts/build_seo.py. */
function slugify(v) {
  return String(v || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
function showId(s) { return s.slug ? slugify(s.slug) : `${s.date}-${slugify(s.venue || s.title) || "show"}`; }

function destination(url) {
  const d = flyers.destination;
  if (typeof d === "string" && d.startsWith("https://")) return { to: d, show: null };
  const today = nyToday();
  const next = (showsFile.shows || [])
    .filter((s) => s.confirmed !== false && /^\d{4}-\d{2}-\d{2}$/.test(s.date) && s.date >= today && !showOver(s.date, s.time))
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!next) return { to: `${url.origin}/`, show: null };
  const label = `${next.date} ${next.venue || ""}`.trim();
  if (String(next.tickets || "").startsWith("https://")) return { to: next.tickets, show: label, kind: "tickets" };
  // No ticket link yet: send people to that show's page on the site instead.
  return { to: `${url.origin}/shows/${showId(next)}/`, show: label, kind: "page" };
}

function isBot(request) {
  const ua = request.headers.get("user-agent") || "";
  if (!ua || ua.length < 20 || BOT_UA.test(ua)) return true;
  const purpose = `${request.headers.get("purpose") || ""} ${request.headers.get("sec-purpose") || ""} ${request.headers.get("x-purpose") || ""} ${request.headers.get("x-moz") || ""}`;
  return /prefetch|preview|prerender/i.test(purpose);
}

async function visitorHash(request) {
  const ip = request.headers.get("cf-connecting-ip") || "";
  const ua = request.headers.get("user-agent") || "";
  const data = new TextEncoder().encode(`${nyToday()}|${ip}|${ua}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function flyerScan(request, env, ctx, url, code) {
  const known = knownCode(code);
  const dest = destination(url);
  if (known && request.method === "GET" && !url.searchParams.has("nocount")) {
    const scan = {
      code,
      bot: isBot(request) ? 1 : 0,
      ts: Date.now(),
      visitor: await visitorHash(request),
      country: (request.cf && request.cf.country) || "",
      region: (request.cf && request.cf.region) || "",
      dest: dest.to,
    };
    ctx.waitUntil(store(env).record(scan).catch(() => {}));
  }
  return new Response(null, {
    status: 302,
    headers: { location: known ? dest.to : `${url.origin}/`, "cache-control": "no-store, max-age=0", "x-robots-tag": "noindex" },
  });
}

// ── stats API ──────────────────────────────────────────────────────
async function keyOk(key) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === STATS_KEY_SHA256;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

async function api(request, env, url) {
  const key = request.headers.get("x-stats-key") || url.searchParams.get("k") || "";
  if (!(await keyOk(key))) return json({ error: "not found" }, 404);

  if (url.pathname === "/api/flyers/stats" && request.method === "GET") {
    const data = await store(env).stats();
    const codes = [];
    for (const letter of Object.keys(flyers.designs)) {
      for (let n = 1; n <= Number(flyers.per_design || 0); n++) codes.push(`${letter}${n}`);
    }
    return json({
      ...data,
      designs: flyers.designs,
      codes,
      defaultSpots: flyers.spots || {},
      destinationNow: destination(url),
      testCode: TEST_CODE,
    });
  }

  if (url.pathname === "/api/flyers/spot" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "bad json" }, 400); }
    const code = String(body.code || "").toUpperCase();
    if (!knownCode(code)) return json({ error: "unknown code" }, 400);
    const spot = String(body.spot || "").trim().slice(0, 200);
    await store(env).setSpot(code, spot);
    return json({ ok: true, code, spot });
  }

  return json({ error: "not found" }, 404);
}

function store(env) {
  return env.SCANS.get(env.SCANS.idFromName("flyers"));
}

async function notFound(request, env) {
  const r = await env.ASSETS.fetch(new Request(new URL("/404.html", request.url)));
  return new Response(r.body, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
}

// ── storage ────────────────────────────────────────────────────────
export class FlyerScans extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL, ts INTEGER NOT NULL, visitor TEXT, country TEXT, region TEXT, dest TEXT)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS scans_code ON scans(code)`);
    try { this.sql.exec(`ALTER TABLE scans ADD COLUMN bot INTEGER NOT NULL DEFAULT 0`); } catch (e) { /* already there */ }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS spots (code TEXT PRIMARY KEY, spot TEXT, updated INTEGER)`);
  }

  record(s) {
    this.sql.exec(`INSERT INTO scans (code, ts, visitor, country, region, dest, bot) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      s.code, s.ts, s.visitor, s.country, s.region, s.dest, s.bot);
    return true;
  }

  setSpot(code, spot) {
    // An empty box means "no spot of my own": fall back to the spot in flyers.json.
    if (!spot) { this.sql.exec(`DELETE FROM spots WHERE code = ?`, code); return true; }
    this.sql.exec(`INSERT INTO spots (code, spot, updated) VALUES (?, ?, ?)
      ON CONFLICT(code) DO UPDATE SET spot = excluded.spot, updated = excluded.updated`, code, spot, Date.now());
    return true;
  }

  stats() {
    const perCode = this.sql.exec(`SELECT code, COUNT(*) AS scans, COUNT(DISTINCT visitor) AS people,
      MIN(ts) AS first, MAX(ts) AS last FROM scans WHERE bot = 0 GROUP BY code`).toArray();
    const recent = this.sql.exec(`SELECT code, ts, country, region FROM scans WHERE bot = 0 ORDER BY ts DESC LIMIT 50`).toArray();
    const daily = this.sql.exec(`SELECT code, ts FROM scans WHERE bot = 0 AND ts > ? ORDER BY ts`, Date.now() - 60 * 864e5).toArray();
    const ignored = this.sql.exec(`SELECT COUNT(*) AS n, MAX(ts) AS last FROM scans WHERE bot = 1`).one();
    const spots = Object.fromEntries(this.sql.exec(`SELECT code, spot FROM spots WHERE spot <> ''`).toArray().map((r) => [r.code, r.spot]));
    return { perCode, recent, daily, spots, ignored, now: Date.now() };
  }
}

// ── stats page ─────────────────────────────────────────────────────
const STATS_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Flyer scans</title>
<style>
:root{--ink:#111;--muted:#666;--line:#ddd;--pink:#ff4fb0;--bg:#fff;--card:#fafafa}
@media (prefers-color-scheme:dark){:root{--ink:#eee;--muted:#aaa;--line:#333;--bg:#111;--card:#1a1a1a}}
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:980px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:1.6rem;margin:0 0 4px}h2{font-size:1.1rem;margin:28px 0 8px}
.sub{color:var(--muted);margin:0 0 16px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px}
.tile b{display:block;font-size:1.8rem;line-height:1.1}.tile span{color:var(--muted);font-size:.85rem}
.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:520px}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:middle}
th{font-size:.8rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
td.n{text-align:right;font-variant-numeric:tabular-nums}th.n{text-align:right}
input{width:100%;min-width:160px;font:inherit;padding:5px 7px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
.bar{height:8px;background:var(--pink);border-radius:4px;min-width:2px}
.ok{color:#2a8a4a;font-size:.8rem}.muted{color:var(--muted)}
button{font:inherit;padding:6px 12px;border-radius:6px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer}
</style></head><body><main>
<h1>Flyer scans</h1>
<p class="sub" id="sub">Loading…</p>
<div class="tiles" id="tiles"></div>
<h2>By design</h2><div class="wrap"><table id="designs"></table></div>
<h2>By spot</h2><p class="muted" style="margin:0 0 6px">Codes that share the same spot name are added together.</p><div class="wrap"><table id="spots"></table></div>
<h2>Every flyer</h2><p class="muted" style="margin:0 0 6px">Type where each flyer went; it saves when you leave the box.</p><div class="wrap"><table id="codes"></table></div>
<h2>By day</h2><div class="wrap"><table id="days"></table></div>
<h2>Latest scans</h2><div class="wrap"><table id="recent"></table></div>
<p class="muted" style="margin-top:28px">A scan is one phone opening a flyer link. People = different phones per day. Link previews and bots aren't counted<span id="ign"></span>. <button id="reload">Refresh</button></p>
</main>
<script>
const key = location.pathname.split('/').filter(Boolean)[1];
const tz = 'America/New_York';
const fmt = t => t ? new Date(t).toLocaleString('en-US',{timeZone:tz,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '';
const day = t => new Date(t).toLocaleDateString('en-CA',{timeZone:tz});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let D;
async function load(){
  const r = await fetch('/api/flyers/stats', {headers:{'x-stats-key':key}, cache:'no-store'});
  if(!r.ok){ document.getElementById('sub').textContent = 'Could not load stats.'; return; }
  D = await r.json(); render();
}
function spotOf(c){ return (D.spots[c] ?? D.defaultSpots[c] ?? '').trim(); }
function render(){
  const by = Object.fromEntries(D.perCode.map(r => [r.code, r]));
  const codes = D.codes;
  const total = codes.reduce((a,c)=>a+(by[c]?.scans||0),0);
  const people = codes.reduce((a,c)=>a+(by[c]?.people||0),0);
  const used = codes.filter(c=>by[c]).length;
  const dest = D.destinationNow;
  document.getElementById('sub').innerHTML = 'Scans go to ' + esc(dest.show ? (dest.kind === 'page' ? 'the show page for ' : 'tickets for ') + dest.show : dest.to) + '. Updated ' + esc(fmt(D.now)) + '.';
  document.getElementById('tiles').innerHTML =
    '<div class="tile"><b>'+total+'</b><span>scans</span></div>' +
    '<div class="tile"><b>'+people+'</b><span>people (per day)</span></div>' +
    '<div class="tile"><b>'+used+' / '+codes.length+'</b><span>flyers scanned at least once</span></div>';
  // designs
  let rows = '<tr><th>Design</th><th>Text</th><th class="n">Scans</th><th class="n">People</th><th class="n">Flyers scanned</th><th class="n">Per flyer</th></tr>';
  for(const [L,text] of Object.entries(D.designs)){
    const cs = codes.filter(c=>c.startsWith(L));
    const s = cs.reduce((a,c)=>a+(by[c]?.scans||0),0), p = cs.reduce((a,c)=>a+(by[c]?.people||0),0);
    rows += '<tr><td><b>'+L+'</b></td><td>'+esc(text)+'</td><td class="n">'+s+'</td><td class="n">'+p+'</td><td class="n">'+cs.filter(c=>by[c]).length+' / '+cs.length+'</td><td class="n">'+(cs.length?(s/cs.length).toFixed(1):'0')+'</td></tr>';
  }
  document.getElementById('designs').innerHTML = rows;
  // spots
  const sp = {};
  for(const c of codes){ const s = spotOf(c); if(!s) continue; (sp[s] ||= {codes:[],scans:0,people:0}); sp[s].codes.push(c); sp[s].scans += by[c]?.scans||0; sp[s].people += by[c]?.people||0; }
  const spList = Object.entries(sp).sort((a,b)=>b[1].scans-a[1].scans);
  const maxS = Math.max(1,...spList.map(x=>x[1].scans));
  rows = '<tr><th>Spot</th><th>Flyers</th><th class="n">Scans</th><th class="n">People</th><th style="width:30%"></th></tr>';
  rows += spList.length ? spList.map(([s,v])=>'<tr><td>'+esc(s)+'</td><td>'+esc(v.codes.join(', '))+'</td><td class="n">'+v.scans+'</td><td class="n">'+v.people+'</td><td><div class="bar" style="width:'+(100*v.scans/maxS)+'%"></div></td></tr>').join('')
    : '<tr><td colspan="5" class="muted">No spots noted yet. Add them under Every flyer.</td></tr>';
  document.getElementById('spots').innerHTML = rows;
  // codes
  rows = '<tr><th>Flyer</th><th>Where it went</th><th class="n">Scans</th><th class="n">People</th><th>Last scan</th></tr>';
  for(const c of codes){
    const r = by[c];
    rows += '<tr><td><b>'+c+'</b></td><td><input data-code="'+c+'" value="'+esc(spotOf(c))+'" placeholder="e.g. Union Sq bodega"> <span class="ok" id="ok-'+c+'"></span></td><td class="n">'+(r?.scans||0)+'</td><td class="n">'+(r?.people||0)+'</td><td>'+esc(fmt(r?.last))+'</td></tr>';
  }
  if(by[D.testCode]) rows += '<tr class="muted"><td>'+D.testCode+'</td><td>test link, not a flyer</td><td class="n">'+by[D.testCode].scans+'</td><td class="n">'+by[D.testCode].people+'</td><td>'+esc(fmt(by[D.testCode].last))+'</td></tr>';
  document.getElementById('codes').innerHTML = rows;
  document.querySelectorAll('input[data-code]').forEach(inp => inp.addEventListener('change', async () => {
    const c = inp.dataset.code, ok = document.getElementById('ok-'+c);
    ok.textContent = 'saving…';
    const r = await fetch('/api/flyers/spot', {method:'POST', headers:{'content-type':'application/json','x-stats-key':key}, body: JSON.stringify({code:c, spot:inp.value})});
    if(r.ok){ const v = inp.value.trim(); if(v) D.spots[c] = v; else delete D.spots[c]; ok.textContent = 'saved'; render(); } else ok.textContent = 'not saved';
  }));
  // days
  const dd = {};
  for(const s of D.daily){ if(s.code===D.testCode) continue; const k = day(s.ts); (dd[k] ||= {}); const L = s.code[0]; dd[k][L] = (dd[k][L]||0)+1; }
  const Ls = Object.keys(D.designs);
  rows = '<tr><th>Day</th>' + Ls.map(L=>'<th class="n">'+L+'</th>').join('') + '<th class="n">Total</th></tr>';
  const days = Object.keys(dd).sort().reverse();
  rows += days.length ? days.map(k=>'<tr><td>'+k+'</td>'+Ls.map(L=>'<td class="n">'+(dd[k][L]||0)+'</td>').join('')+'<td class="n">'+Object.values(dd[k]).reduce((a,b)=>a+b,0)+'</td></tr>').join('')
    : '<tr><td colspan="'+(Ls.length+2)+'" class="muted">No scans yet.</td></tr>';
  document.getElementById('days').innerHTML = rows;
  // recent
  const rec = D.recent.filter(s=>s.code!==D.testCode);
  rows = '<tr><th>When</th><th>Flyer</th><th>Spot</th><th>Phone location</th></tr>';
  rows += rec.length ? rec.map(s=>'<tr><td>'+esc(fmt(s.ts))+'</td><td>'+esc(s.code)+'</td><td>'+esc(spotOf(s.code))+'</td><td class="muted">'+esc([s.region,s.country].filter(Boolean).join(', '))+'</td></tr>').join('')
    : '<tr><td colspan="4" class="muted">No scans yet.</td></tr>';
  document.getElementById('recent').innerHTML = rows;
  document.getElementById('ign').textContent = D.ignored && D.ignored.n ? ' (' + D.ignored.n + ' ignored so far)' : '';
}
document.getElementById('reload').onclick = load;
load();
</script></body></html>`;
