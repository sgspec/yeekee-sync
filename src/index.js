/**
 * yeekee-sync Worker v1.0.0
 * POST /ingest            (header X-Secret)  รับผล/สูตรจาก userbot → D1
 * GET  /api/day?type=n5&date=YYYY-MM-DD      ผล + สูตรกลุ่ม ของวันนั้น
 * GET  /api/latest?type=n5                    ผลล่าสุด 1 รอบ + สูตรรอบถัดไป
 * GET  /api/types                             ประเภทที่มีข้อมูลวันนี้
 */

const BKK_OFFSET = 7 * 3600 * 1000;
const todayBkk = () => new Date(Date.now() + BKK_OFFSET).toISOString().slice(0, 10);

function cors(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function json(env, data, status = 200, cache = 'public, max-age=15') {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, ...cors(env) },
  });
}

const okType = (t) => /^(n|vip)\d{1,2}$/.test(t || '');
const okDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

async function ingest(req, env) {
  if (!env.SECRET || req.headers.get('X-Secret') !== env.SECRET) return json(env, { error: 'unauthorized' }, 401, 'no-store');
  let p;
  try { p = await req.json(); } catch { return json(env, { error: 'bad json' }, 400, 'no-store'); }
  if (!okType(p.type) || !okDate(p.date) || !Array.isArray(p.rows) || !p.rows.length) {
    return json(env, { error: 'bad payload' }, 400, 'no-store');
  }
  const rows = p.rows.slice(0, 400);
  let stmts = [];

  // --- แก้ปัญหาข้ามเที่ยงคืน ---
  // ยี่กี m นาที มีวันละ 1440/m รอบ รอบสุดท้ายออก 00:00 (เป็นของเมื่อวาน)
  // บอทในกลุ่มชอบส่งผลรอบเมื่อวานปนมาในข้อความหลังเที่ยงคืน (หัวข้อความเป็นวันใหม่)
  // และบางทีนับรอบต่อจากเมื่อวาน (เช่น 145 แทนรอบ 1)
  const m = parseInt(String(p.type).replace(/\D/g, ''), 10) || 5;
  const perDay = Math.round(1440 / m);
  const nowB = new Date(Date.now() + BKK_OFFSET);
  const nowMin = nowB.getUTCHours() * 60 + nowB.getUTCMinutes();
  const prevDay = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
  const fix = (r, isResult) => {
    let round = r.round, d = p.date;
    if (round > perDay) round = round - perDay;               // 145 → 1
    const at = round * m;                                      // นาทีของวันที่รอบนี้ปิด (1440 = เที่ยงคืน)
    if (at >= 1440) d = prevDay(p.date);                       // รอบ 00:00 = รอบสุดท้ายของเมื่อวาน
    else if (isResult && p.date === todayBkk() && at > nowMin + 20) d = prevDay(p.date); // ผลที่ยังไม่ถึงเวลา = ของเมื่อวาน
    return { ...r, round, d };
  };

  if (p.kind === 'results') {
    const q = env.DB.prepare(
      `INSERT INTO results (type, d, round, t, four, two) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(type, d, round) DO UPDATE SET t=excluded.t, four=excluded.four, two=excluded.two`
    );
    stmts = rows
      .filter((r) => Number.isInteger(r.round) && r.round > 0 && /^\d{4}$/.test(r.four) && /^\d{2}$/.test(r.two))
      .map((r) => fix(r, true))
      .map((r) => q.bind(p.type, r.d, r.round, String(r.time || ''), r.four, r.two));
  } else if (p.kind === 'tips') {
    const q = env.DB.prepare(
      `INSERT INTO tips (type, d, round, close_t, three, two, win, rood) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT(type, d, round) DO UPDATE SET close_t=excluded.close_t, three=excluded.three, two=excluded.two, win=excluded.win, rood=excluded.rood`
    );
    const clean = (s) => String(s || '').replace(/[^\d,]/g, '').slice(0, 120);
    stmts = rows
      .filter((r) => Number.isInteger(r.round) && r.round > 0)
      .map((r) => fix(r, false))
      .map((r) => q.bind(p.type, r.d, r.round, String(r.close || '').slice(0, 5), clean(r.three), clean(r.two), clean(r.win), clean(r.rood)));
  } else {
    return json(env, { error: 'bad kind' }, 400, 'no-store');
  }

  if (stmts.length) await env.DB.batch(stmts);
  return json(env, { ok: true, saved: stmts.length }, 200, 'no-store');
}

async function day(url, env) {
  const type = url.searchParams.get('type') || 'n5';
  const d = url.searchParams.get('date') || todayBkk();
  if (!okType(type) || !okDate(d)) return json(env, { error: 'bad params' }, 400);
  const [res, tips] = await env.DB.batch([
    env.DB.prepare('SELECT round, t, four, two FROM results WHERE type=?1 AND d=?2 ORDER BY round').bind(type, d),
    env.DB.prepare('SELECT round, close_t, three, two, win, rood FROM tips WHERE type=?1 AND d=?2 ORDER BY round').bind(type, d),
  ]);
  return json(env, { type, date: d, results: res.results, tips: tips.results });
}

async function latest(url, env) {
  const type = url.searchParams.get('type') || 'n5';
  if (!okType(type)) return json(env, { error: 'bad params' }, 400);
  const r = await env.DB.prepare('SELECT d, round, t, four, two FROM results WHERE type=?1 ORDER BY d DESC, round DESC LIMIT 1').bind(type).first();
  const tip = await env.DB.prepare('SELECT d, round, close_t, three, two, win, rood FROM tips WHERE type=?1 ORDER BY d DESC, round DESC LIMIT 1').bind(type).first();
  return json(env, { type, result: r || null, next_tip: tip || null }, 200, 'public, max-age=10');
}

async function types(env) {
  const r = await env.DB.prepare('SELECT type, COUNT(*) n, MAX(round) last_round FROM results WHERE d=?1 GROUP BY type').bind(todayBkk()).all();
  return json(env, { date: todayBkk(), types: r.results });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(env) });
    try {
      if (req.method === 'POST' && url.pathname === '/ingest') return await ingest(req, env);
      if (req.method === 'GET' && url.pathname === '/api/day') return await day(url, env);
      if (req.method === 'GET' && url.pathname === '/api/latest') return await latest(url, env);
      if (req.method === 'GET' && url.pathname === '/api/types') return await types(env);
      if (url.pathname === '/') return json(env, { ok: true, service: 'yeekee-sync', today: todayBkk() }, 200, 'no-store');
      return json(env, { error: 'not found' }, 404);
    } catch (e) {
      return json(env, { error: 'server error', detail: String(e && e.message || e) }, 500, 'no-store');
    }
  },

  // ลบข้อมูลเก่ากว่า 60 วัน วันละครั้ง
  async scheduled(event, env) {
    const cut = new Date(Date.now() + BKK_OFFSET - 60 * 864e5).toISOString().slice(0, 10);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM results WHERE d < ?1').bind(cut),
      env.DB.prepare('DELETE FROM tips WHERE d < ?1').bind(cut),
    ]);
  },
};
