// @ts-nocheck
import {
  DEFAULT_PE_CONFIG,
  DEFAULT_DS_BANDS,
  DEFAULT_SENTIMENT_VALUES,
  DEFAULT_EVENT_VALUES,
  calculateFundamentalValue,
} from './price-engine';

const now = () => new Date().toISOString();
const istDay = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const currentPeriod = () => istDay().slice(0, 7);
const uuid = () => crypto.randomUUID();
const symFormat = /^[A-Z0-9_-]{2,16}$/;
const err = (msg: string, status = 400) => { throw Object.assign(new Error(msg), { status }); };
const q = (db: any, sql: string, ...v: any[]) => db.prepare(sql).bind(...v);
const all = async (db: any, sql: string, ...v: any[]) => (await q(db, sql, ...v).all()).results || [];
const one = (db: any, sql: string, ...v: any[]) => q(db, sql, ...v).first();
const audit = (db: any, actor: string, action: string, obj: string, details = '') =>
  q(db, 'INSERT INTO audit(actor,action,object,details,created_at) VALUES(?,?,?,?,?)', actor, action, obj, String(details), now());

function parseJson(raw: any, fallback: any) {
  if (!raw) return fallback;
  try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return fallback; }
}

function nextScheduledCalc(cfg: any) {
  const ist = new Date(Date.now() + 19800000);
  const [hh, mm] = String(cfg?.publish_time || '16:00').split(':').map(Number);
  if (cfg?.schedule_mode === 'manual') return 'Manual only';
  if (cfg?.schedule_mode === 'daily') {
    const next = new Date(ist);
    next.setUTCHours(hh || 16, mm || 0, 0, 0);
    if (next <= ist) next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 16).replace('T', ' ') + ' IST';
  }
  // weekly_friday
  const next = new Date(ist);
  const day = ist.getUTCDay(); // 5 = Friday
  let diff = (5 - day + 7) % 7;
  next.setUTCDate(ist.getUTCDate() + diff);
  next.setUTCHours(hh || 16, mm || 0, 0, 0);
  if (diff === 0 && next <= ist) next.setUTCDate(next.getUTCDate() + 7);
  return next.toISOString().slice(0, 16).replace('T', ' ') + ' IST (Fri)';
}

async function getActiveConfig(db: any) {
  const row = await one(db, 'SELECT * FROM pe_config WHERE active=1 ORDER BY version DESC LIMIT 1');
  if (!row) return { ...DEFAULT_PE_CONFIG };
  return {
    version: Number(row.version),
    cpi_multiplier_bps: Number(row.cpi_multiplier_bps),
    max_move_bps: Number(row.max_move_bps),
    enable_cpi: Number(row.enable_cpi),
    enable_demand_supply: Number(row.enable_demand_supply),
    enable_sentiment: Number(row.enable_sentiment),
    enable_events: Number(row.enable_events),
    schedule_mode: row.schedule_mode,
    publish_time: row.publish_time,
    ds_bands: parseJson(row.ds_bands_json, DEFAULT_DS_BANDS),
    sentiment_values: parseJson(row.sentiment_values_json, DEFAULT_SENTIMENT_VALUES),
    event_values: parseJson(row.event_values_json, DEFAULT_EVENT_VALUES),
    updated_by: row.updated_by,
    created_at: row.created_at,
  };
}

async function runCalculationForSymbol(db: any, symbol: string, period: string, actorId: string, cfg: any) {
  const today = istDay();
  const share = await one(db, 'SELECT * FROM shares WHERE symbol=?', symbol);
  if (!share) err('Share not found', 404);

  // Previous official Fundamental Value: latest published value, otherwise share's opening price
  const lastPublished = await one(
    db,
    "SELECT published_value, final_value, created_at FROM pe_calculations WHERE symbol=? AND status='published' ORDER BY published_at DESC, created_at DESC LIMIT 1",
    symbol
  );
  const prevFundamental = lastPublished?.published_value ?? share.opening ?? share.price;

  // Latest two APPROVED CPI records for this company
  const cpis = await all(
    db,
    "SELECT * FROM pe_cpi_records WHERE symbol=? AND status='approved' ORDER BY effective_date DESC, created_at DESC LIMIT 2",
    symbol
  );
  const currentCpi = cpis[0]?.cpi_value ?? null;
  const previousCpi = cpis[1]?.cpi_value ?? null;
  const cpiRating = cpis[0]?.rating || '';

  // Live valid open buy/sell quantities from Clearing House order book (status = 'pending')
  const ob = await one(
    db,
    "SELECT COALESCE(SUM(CASE WHEN side='buy' THEN qty ELSE 0 END),0) buy_qty, COALESCE(SUM(CASE WHEN side='sell' THEN qty ELSE 0 END),0) sell_qty FROM clearing_orders WHERE symbol=? AND status='pending'",
    symbol
  );

  // Approved sentiment for this company & period (falls back to latest approved)
  const sentiment =
    (await one(
      db,
      "SELECT * FROM pe_sentiment_records WHERE symbol=? AND period=? AND status='approved' ORDER BY created_at DESC LIMIT 1",
      symbol,
      period
    )) ||
    (await one(
      db,
      "SELECT * FROM pe_sentiment_records WHERE symbol=? AND status='approved' ORDER BY effective_date DESC, created_at DESC LIMIT 1",
      symbol
    ));

  // Approved corporate events for this company (not expired, not already applied in a published calc for this period)
  const events = await all(
    db,
    "SELECT * FROM pe_events WHERE symbol=? AND status='approved' ORDER BY effective_date DESC, created_at DESC LIMIT 50",
    symbol
  );
  const priorCalcs = await all(
    db,
    "SELECT events_json FROM pe_calculations WHERE symbol=? AND period=? AND status='published'",
    symbol,
    period
  );
  const appliedEventIds: string[] = [];
  for (const pc of priorCalcs) {
    for (const ev of parseJson(pc.events_json, [])) {
      if (ev?.id) appliedEventIds.push(ev.id);
    }
  }

  const verRow = await one(db, 'SELECT COALESCE(MAX(version),0) v FROM pe_calculations WHERE symbol=? AND period=?', symbol, period);
  const nextVer = Number(verRow?.v || 0) + 1;

  // Run pure deterministic decimal/bps calculation (NEVER touches shares.price!)
  const calc = calculateFundamentalValue({
    symbol,
    period,
    today,
    prevFundamental,
    ltp: Number(share.price),
    currentCpi,
    previousCpi,
    cpiRating,
    buyQty: Number(ob?.buy_qty || 0),
    sellQty: Number(ob?.sell_qty || 0),
    sentiment,
    events,
    appliedEventIds,
    config: cfg,
  });

  const calcId = uuid();
  const t = now();
  const batch: any[] = [
    q(
      db,
      `INSERT INTO pe_calculations(
        id, symbol, period, version, prev_fundamental, current_cpi, previous_cpi, cpi_rating,
        fundamental_bps, buy_qty, sell_qty, ds_ratio, ds_bps,
        sentiment_id, sentiment_category, sentiment_bps, events_json, event_bps,
        total_bps, raw_value, limit_bps, final_value, published_value, limit_applied,
        ltp_at_calc, price_diff, deviation_pct, status, reason, config_version, alerts_json, actor, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      calcId,
      symbol,
      period,
      nextVer,
      calc.prev_fundamental,
      calc.current_cpi,
      calc.previous_cpi,
      calc.cpi_rating,
      calc.fundamental_bps,
      calc.buy_qty,
      calc.sell_qty,
      calc.ds_ratio,
      calc.ds_bps,
      calc.sentiment_id,
      calc.sentiment_category,
      calc.sentiment_bps,
      JSON.stringify(calc.events),
      calc.event_bps,
      calc.total_bps,
      calc.raw_value,
      calc.limit_bps,
      calc.final_value,
      null,
      calc.limit_applied,
      calc.ltp_at_calc,
      calc.price_diff,
      calc.deviation_pct,
      calc.status,
      calc.reason,
      calc.config_version,
      JSON.stringify(calc.alerts),
      actorId,
      t
    ),
    audit(db, actorId, 'Price Engine calculation', symbol, `${calc.status} | v${nextVer} | total ${calc.total_bps} bps | FV ${calc.final_value ?? 'incomplete'}`),
  ];

  for (const al of calc.alerts) {
    batch.push(
      q(
        db,
        'INSERT INTO pe_alerts(id, symbol, severity, code, message, calc_id, acknowledged, created_at) VALUES(?,?,?,?,?,?,0,?)',
        uuid(),
        symbol,
        al.severity,
        al.code,
        al.message,
        calcId,
        t
      )
    );
  }

  await db.batch(batch);
  return { id: calcId, ...calc, version: nextVer, created_at: t };
}

export async function handlePriceEngineApi(path: string, method: string, b: any, url: URL, db: any, actor: any, json: any) {
  const cfg = await getActiveConfig(db);

  if (path === 'admin/pe/dashboard' && method === 'GET') {
    const shares = await all(db, 'SELECT * FROM shares ORDER BY class DESC NULLS LAST, symbol ASC');
    const latestCalcs = await all(
      db,
      `SELECT DISTINCT ON (symbol) * FROM pe_calculations ORDER BY symbol, created_at DESC, version DESC`
    );
    const latestPub = await all(
      db,
      `SELECT DISTINCT ON (symbol) symbol, published_value, published_at, period FROM pe_calculations WHERE status='published' ORDER BY symbol, published_at DESC, created_at DESC`
    );
    const prevPub = await all(
      db,
      `SELECT symbol, published_value, published_at FROM (
         SELECT symbol, published_value, published_at, ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY published_at DESC, created_at DESC) rn
         FROM pe_calculations WHERE status='published'
       ) t WHERE rn=2`
    );
    const obRows = await all(
      db,
      "SELECT symbol, COALESCE(SUM(CASE WHEN side='buy' THEN qty ELSE 0 END),0) buy_qty, COALESCE(SUM(CASE WHEN side='sell' THEN qty ELSE 0 END),0) sell_qty FROM clearing_orders WHERE status='pending' GROUP BY symbol"
    );
    const alerts = await all(db, 'SELECT * FROM pe_alerts ORDER BY acknowledged ASC, created_at DESC LIMIT 60');
    const cpiRecords = await all(db, 'SELECT * FROM pe_cpi_records ORDER BY created_at DESC LIMIT 80');
    const sentiments = await all(db, 'SELECT * FROM pe_sentiment_records ORDER BY created_at DESC LIMIT 80');
    const events = await all(db, 'SELECT * FROM pe_events ORDER BY created_at DESC LIMIT 80');
    const configHistory = await all(db, 'SELECT version, cpi_multiplier_bps, max_move_bps, schedule_mode, publish_time, active, updated_by, created_at FROM pe_config ORDER BY version DESC LIMIT 20');
    const logs = await all(db, "SELECT * FROM audit WHERE action LIKE 'Price Engine%' OR action LIKE 'PE %' ORDER BY id DESC LIMIT 60");

    const calcMap = Object.fromEntries(latestCalcs.map((c: any) => [c.symbol, { ...c, events: parseJson(c.events_json, []), alerts: parseJson(c.alerts_json, []) }]));
    const pubMap = Object.fromEntries(latestPub.map((p: any) => [p.symbol, p]));
    const prevPubMap = Object.fromEntries(prevPub.map((p: any) => [p.symbol, p]));
    const obMap = Object.fromEntries(obRows.map((o: any) => [o.symbol, o]));

    const companies = shares.map((s: any) => {
      const c = calcMap[s.symbol] || null;
      const pub = pubMap[s.symbol] || null;
      const pPub = prevPubMap[s.symbol] || null;
      const ob = obMap[s.symbol] || { buy_qty: 0, sell_qty: 0 };
      const currentFv = pub?.published_value ?? c?.final_value ?? s.opening;
      const prevFv = pPub?.published_value ?? c?.prev_fundamental ?? s.opening;
      const ltp = Number(s.price);
      const diff = ltp - Number(currentFv);
      const devPct = Number(currentFv) > 0 ? Math.round((diff / Number(currentFv)) * 10000) / 100 : 0;
      return {
        symbol: s.symbol,
        name: s.name || `Class ${s.class}`,
        active: s.active,
        ltp,
        prev_ltp: Number(s.previous),
        current_fv: Number(currentFv),
        prev_fv: Number(prevFv),
        published_at: pub?.published_at || null,
        diff,
        deviation_pct: devPct,
        buy_qty: Number(ob.buy_qty || 0),
        sell_qty: Number(ob.sell_qty || 0),
        latest_calc: c,
      };
    });

    const lastCalcTime = latestCalcs.reduce((m: any, c: any) => (!m || c.created_at > m ? c.created_at : m), null);

    return json({
      config: cfg,
      config_history: configHistory,
      current_period: currentPeriod(),
      last_calc_time: lastCalcTime,
      next_scheduled: nextScheduledCalc(cfg),
      summary: {
        total_companies: shares.length,
        published_count: latestPub.length,
        pending_inputs:
          cpiRecords.filter((r: any) => r.status === 'pending').length +
          sentiments.filter((r: any) => r.status === 'pending').length +
          events.filter((r: any) => r.status === 'pending').length,
        open_alerts: alerts.filter((a: any) => !a.acknowledged).length,
      },
      companies,
      cpi_records: cpiRecords,
      sentiments,
      events,
      alerts,
      logs,
    });
  }

  if (path === 'admin/pe/company' && method === 'GET') {
    const sym = String(url.searchParams.get('symbol') || '').trim().toUpperCase();
    if (!symFormat.test(sym)) err('Invalid share symbol');
    const share = await one(db, 'SELECT * FROM shares WHERE symbol=?', sym);
    if (!share) err('Share not found', 404);
    const history = (await all(db, 'SELECT * FROM pe_calculations WHERE symbol=? ORDER BY created_at DESC, version DESC LIMIT 50', sym)).map((c: any) => ({
      ...c,
      events: parseJson(c.events_json, []),
      alerts: parseJson(c.alerts_json, []),
    }));
    const cpi = await all(db, 'SELECT * FROM pe_cpi_records WHERE symbol=? ORDER BY effective_date DESC, created_at DESC LIMIT 30', sym);
    const sentiments = await all(db, 'SELECT * FROM pe_sentiment_records WHERE symbol=? ORDER BY effective_date DESC, created_at DESC LIMIT 30', sym);
    const events = await all(db, 'SELECT * FROM pe_events WHERE symbol=? ORDER BY effective_date DESC, created_at DESC LIMIT 30', sym);
    const alerts = await all(db, 'SELECT * FROM pe_alerts WHERE symbol=? ORDER BY created_at DESC LIMIT 30', sym);
    const ob = await one(db, "SELECT COALESCE(SUM(CASE WHEN side='buy' THEN qty ELSE 0 END),0) buy_qty, COALESCE(SUM(CASE WHEN side='sell' THEN qty ELSE 0 END),0) sell_qty FROM clearing_orders WHERE symbol=? AND status='pending'", sym);
    return json({ share, history, cpi, sentiments, events, alerts, order_book: ob, config: cfg });
  }

  if (method !== 'POST') err('Not found', 404);

  if (path === 'admin/pe/cpi') {
    const sym = String(b.symbol || '').trim().toUpperCase();
    const val = Number(b.cpi_value);
    const period = String(b.period || currentPeriod()).trim();
    if (!symFormat.test(sym)) err('Select a valid company');
    if (!Number.isFinite(val) || val < 0 || val > 1000) err('CPI value must be between 0 and 1000');
    if (!/^\d{4}-\d{2}$/.test(period) && period.length < 3) err('Enter a valid reporting period');
    const id = uuid();
    const status = b.auto_approve === true ? 'approved' : 'pending';
    const t = now();
    await db.batch([
      q(
        db,
        'INSERT INTO pe_cpi_records(id, symbol, cpi_value, rating, period, notes, effective_date, status, entered_by, approved_by, created_at, decided_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        id, sym, val, String(b.rating || '').slice(0, 40), period, String(b.notes || '').slice(0, 400),
        b.effective_date || istDay(), status, actor.id, status === 'approved' ? actor.id : null, t, status === 'approved' ? t : null
      ),
      audit(db, actor.id, 'PE CPI recorded', sym, `${val} (${period}) — ${status}`),
    ]);
    return json({ ok: true, id, status });
  }

  if (path === 'admin/pe/cpi-decide') {
    const id = String(b.id || '');
    const decision = b.decision === 'approve' ? 'approved' : b.decision === 'reject' ? 'rejected' : '';
    if (!id || !decision) err('Invalid decision');
    const r = await one(db, 'SELECT * FROM pe_cpi_records WHERE id=?', id);
    if (!r) err('CPI record not found', 404);
    await db.batch([
      q(db, 'UPDATE pe_cpi_records SET status=?, approved_by=?, decided_at=? WHERE id=?', decision, actor.id, now(), id),
      audit(db, actor.id, 'PE CPI ' + decision, r.symbol, `${r.cpi_value} (${r.period})`),
    ]);
    return json({ ok: true });
  }

  if (path === 'admin/pe/sentiment') {
    const sym = String(b.symbol || '').trim().toUpperCase();
    const category = String(b.category || '');
    const period = String(b.period || currentPeriod()).trim();
    const reason = String(b.reason || '').trim();
    if (!symFormat.test(sym)) err('Select a valid company');
    if (!(category in cfg.sentiment_values)) err('Select a valid sentiment category');
    if (reason.length < 3) err('Enter a reason for this sentiment');
    const dup = await one(db, "SELECT id FROM pe_sentiment_records WHERE symbol=? AND period=? AND status IN ('pending','approved')", sym, period);
    if (dup) err(`Active sentiment already exists for ${sym} in ${period}`, 409);
    const id = uuid();
    const adjBps = Number(cfg.sentiment_values[category] ?? 0);
    const status = b.auto_approve === true ? 'approved' : 'pending';
    const t = now();
    await db.batch([
      q(
        db,
        'INSERT INTO pe_sentiment_records(id, symbol, category, adjustment_bps, reason, effective_date, period, status, entered_by, approved_by, created_at, decided_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        id, sym, category, adjBps, reason.slice(0, 400), b.effective_date || istDay(), period, status, actor.id,
        status === 'approved' ? actor.id : null, t, status === 'approved' ? t : null
      ),
      audit(db, actor.id, 'PE Sentiment recorded', sym, `${category} (${adjBps} bps) — ${status}`),
    ]);
    return json({ ok: true, id, status });
  }

  if (path === 'admin/pe/sentiment-decide') {
    const id = String(b.id || '');
    const decision = b.decision === 'approve' ? 'approved' : b.decision === 'reject' ? 'rejected' : '';
    if (!id || !decision) err('Invalid decision');
    const r = await one(db, 'SELECT * FROM pe_sentiment_records WHERE id=?', id);
    if (!r) err('Sentiment record not found', 404);
    await db.batch([
      q(db, 'UPDATE pe_sentiment_records SET status=?, approved_by=?, decided_at=? WHERE id=?', decision, actor.id, now(), id),
      audit(db, actor.id, 'PE Sentiment ' + decision, r.symbol, `${r.category} (${r.period})`),
    ]);
    return json({ ok: true });
  }

  if (path === 'admin/pe/event') {
    const sym = String(b.symbol || '').trim().toUpperCase();
    const title = String(b.title || '').trim();
    const impact = String(b.impact_level || '');
    const period = String(b.period || currentPeriod()).trim();
    if (!symFormat.test(sym)) err('Select a valid company');
    if (title.length < 3) err('Enter an event title');
    if (!(impact in cfg.event_values)) err('Select a valid impact level');
    const adjBps = Number(cfg.event_values[impact] ?? 0);
    // Warn if a CPI record already mentions similar keywords in the same period
    const cpiNote = await one(db, "SELECT id, notes FROM pe_cpi_records WHERE symbol=? AND period=? AND status='approved' LIMIT 1", sym, period);
    const overlap = cpiNote && cpiNote.notes && cpiNote.notes.toLowerCase().includes(title.toLowerCase().slice(0, 8)) ? 1 : 0;
    const id = uuid();
    const status = b.auto_approve === true ? 'approved' : 'pending';
    const t = now();
    await db.batch([
      q(
        db,
        'INSERT INTO pe_events(id, symbol, title, description, category, impact_level, adjustment_bps, evidence, effective_date, expiry_date, period, status, overlap_warning, entered_by, approved_by, created_at, decided_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id, sym, title.slice(0, 120), String(b.description || '').slice(0, 500), String(b.category || 'Corporate').slice(0, 40),
        impact, adjBps, String(b.evidence || '').slice(0, 400), b.effective_date || istDay(), b.expiry_date || null,
        period, status, overlap, actor.id, status === 'approved' ? actor.id : null, t, status === 'approved' ? t : null
      ),
      audit(db, actor.id, 'PE Event recorded', sym, `${title} (${impact}, ${adjBps} bps) — ${status}`),
    ]);
    return json({ ok: true, id, status, overlap_warning: !!overlap });
  }

  if (path === 'admin/pe/event-decide') {
    const id = String(b.id || '');
    const decision = b.decision === 'approve' ? 'approved' : b.decision === 'reject' ? 'rejected' : '';
    if (!id || !decision) err('Invalid decision');
    const r = await one(db, 'SELECT * FROM pe_events WHERE id=?', id);
    if (!r) err('Corporate event not found', 404);
    await db.batch([
      q(db, 'UPDATE pe_events SET status=?, approved_by=?, decided_at=? WHERE id=?', decision, actor.id, now(), id),
      audit(db, actor.id, 'PE Event ' + decision, r.symbol, `${r.title} (${r.period})`),
    ]);
    return json({ ok: true });
  }

  if (path === 'admin/pe/calculate') {
    const period = String(b.period || currentPeriod()).trim();
    const sym = b.symbol ? String(b.symbol).trim().toUpperCase() : null;
    if (sym) {
      if (!symFormat.test(sym)) err('Invalid share symbol');
      const result = await runCalculationForSymbol(db, sym, period, actor.id, cfg);
      return json({ ok: true, results: [result] });
    }
    const shares = await all(db, 'SELECT symbol FROM shares WHERE active=1 ORDER BY class DESC NULLS LAST, symbol ASC');
    const results = [];
    for (const s of shares) {
      results.push(await runCalculationForSymbol(db, s.symbol, period, actor.id, cfg));
    }
    return json({ ok: true, results });
  }

  if (path === 'admin/pe/publish') {
    const id = String(b.calc_id || '');
    if (!id) err('Select a calculation to publish');
    const c = await one(db, 'SELECT * FROM pe_calculations WHERE id=?', id);
    if (!c) err('Calculation not found', 404);
    if (c.status === 'published') err('Calculation is already published', 409);
    if (c.status !== 'calculated' || c.final_value === null) err('Only complete calculated values can be published', 409);
    const t = now();
    await db.batch([
      q(db, "UPDATE pe_calculations SET status='published', published_value=final_value, published_at=?, published_by=? WHERE id=?", t, actor.id, id),
      audit(db, actor.id, 'PE Fundamental Value published', c.symbol, `Period ${c.period} | v${c.version} | ₹${(Number(c.final_value) / 100).toFixed(2)}`),
    ]);
    // NOTE: shares.price (LTP) is intentionally NEVER updated here!
    return json({ ok: true, symbol: c.symbol, published_value: Number(c.final_value) });
  }

  if (path === 'admin/pe/settings') {
    const nextVer = Number(cfg.version || 1) + 1;
    const cpiMult = Math.round(Number(b.cpi_multiplier_bps ?? cfg.cpi_multiplier_bps));
    const maxMove = Math.round(Number(b.max_move_bps ?? cfg.max_move_bps));
    const mode = String(b.schedule_mode || cfg.schedule_mode);
    const pubTime = String(b.publish_time || cfg.publish_time);
    if (cpiMult < 0 || cpiMult > 1000 || maxMove < 50 || maxMove > 10000) err('Settings out of allowed range');
    if (!['manual', 'daily', 'weekly_friday'].includes(mode)) err('Invalid schedule mode');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(pubTime)) err('Invalid publish time (HH:MM)');
    const dsBands = Array.isArray(b.ds_bands) ? b.ds_bands : cfg.ds_bands;
    const sentVals = b.sentiment_values && typeof b.sentiment_values === 'object' ? b.sentiment_values : cfg.sentiment_values;
    const evtVals = b.event_values && typeof b.event_values === 'object' ? b.event_values : cfg.event_values;
    await db.batch([
      q(db, 'UPDATE pe_config SET active=0 WHERE active=1'),
      q(
        db,
        `INSERT INTO pe_config(version, cpi_multiplier_bps, max_move_bps, enable_cpi, enable_demand_supply, enable_sentiment, enable_events, schedule_mode, publish_time, ds_bands_json, sentiment_values_json, event_values_json, active, updated_by, created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
        nextVer, cpiMult, maxMove,
        b.enable_cpi ? 1 : 0, b.enable_demand_supply ? 1 : 0, b.enable_sentiment ? 1 : 0, b.enable_events ? 1 : 0,
        mode, pubTime, JSON.stringify(dsBands), JSON.stringify(sentVals), JSON.stringify(evtVals), actor.id, now()
      ),
      audit(db, actor.id, 'PE Settings updated', 'CONFIG', `v${nextVer} | CPI ${cpiMult} bps | limit ±${maxMove} bps | ${mode}`),
    ]);
    return json({ ok: true, version: nextVer });
  }

  if (path === 'admin/pe/alert-ack') {
    const id = String(b.id || '');
    if (!id) err('Invalid alert');
    await q(db, 'UPDATE pe_alerts SET acknowledged=1, acknowledged_by=? WHERE id=?', actor.id, id).run();
    return json({ ok: true });
  }

  err('Not found', 404);
}
