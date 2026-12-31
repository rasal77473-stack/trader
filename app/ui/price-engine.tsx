// @ts-nocheck
'use client';
import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity, RefreshCw, CheckCircle2, AlertCircle, Clock, Shield, SlidersHorizontal,
  Search, ChevronRight, Plus, Check, X, Layers, BarChart3, Radio, FileText
} from 'lucide-react';

const money = (paise: any) => paise === null || paise === undefined ? '—' : `₹${(Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const bpsFmt = (bps: any) => {
  const n = Number(bps || 0) / 100;
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
};
const stamp = (t: any) => t ? new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
const toneFor = (s: string) => s === 'published' || s === 'approved' ? 'positive' : s === 'failed' || s === 'rejected' ? 'negative' : s === 'incomplete' || s === 'pending' || s === 'requires_review' ? 'warning' : 'neutral';

export default function PriceEngineView({ api, toast }: { api: any; toast: any }) {
  const [tab, setTab] = useState('Overview');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedSym, setSelectedSym] = useState('');
  const [detail, setDetail] = useState<any>(null);

  // Input forms
  const [inputType, setInputType] = useState('CPI');
  const [cpiForm, setCpiForm] = useState({ symbol: '', cpi_value: '', rating: '', period: '', notes: '', auto_approve: true });
  const [sentForm, setSentForm] = useState({ symbol: '', category: 'Neutral', period: '', reason: '', auto_approve: true });
  const [evtForm, setEvtForm] = useState({ symbol: '', title: '', category: 'Corporate', impact_level: 'Moderate Positive', period: '', expiry_date: '', description: '', evidence: '', auto_approve: true });

  // Settings form
  const [cfgForm, setCfgForm] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const res = await api('admin/pe/dashboard');
      setData(res);
      const p = res.current_period;
      const firstSym = res.companies?.[0]?.symbol || '';
      setCpiForm((f) => ({ ...f, symbol: f.symbol || firstSym, period: f.period || p }));
      setSentForm((f) => ({ ...f, symbol: f.symbol || firstSym, period: f.period || p }));
      setEvtForm((f) => ({ ...f, symbol: f.symbol || firstSym, period: f.period || p }));
      setCfgForm((prev: any) => prev || {
        cpi_multiplier_pct: (res.config.cpi_multiplier_bps / 100).toString(),
        max_move_pct: (res.config.max_move_bps / 100).toString(),
        enable_cpi: !!res.config.enable_cpi,
        enable_demand_supply: !!res.config.enable_demand_supply,
        enable_sentiment: !!res.config.enable_sentiment,
        enable_events: !!res.config.enable_events,
        schedule_mode: res.config.schedule_mode,
        publish_time: res.config.publish_time,
      });
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setLoading(false);
    }
  }, [api, toast]);

  useEffect(() => { load(); }, [load]);

  const openDetail = useCallback(async (sym: string) => {
    setSelectedSym(sym);
    setTab('Detail');
    try {
      setDetail(await api(`admin/pe/company?symbol=${encodeURIComponent(sym)}`));
    } catch (e: any) {
      toast(e.message, true);
    }
  }, [api, toast]);

  async function calculate(symbol?: string) {
    setBusy(true);
    try {
      const res = await api('admin/pe/calculate', { symbol: symbol || undefined, period: data?.current_period });
      const ok = res.results?.filter((r: any) => r.status === 'calculated').length || 0;
      const inc = res.results?.filter((r: any) => r.status === 'incomplete').length || 0;
      toast(`Calculated ${ok} share${ok === 1 ? '' : 's'}${inc ? ` (${inc} incomplete — check CPI)` : ''}`);
      await load();
      if (selectedSym && tab === 'Detail') openDetail(selectedSym);
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function publish(calcId: string) {
    setBusy(true);
    try {
      await api('admin/pe/publish', { calc_id: calcId });
      toast('Fundamental Value published (LTP unchanged)');
      await load();
      if (selectedSym && tab === 'Detail') openDetail(selectedSym);
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function submitInput(path: string, body: any, msg: string, reset: () => void) {
    setBusy(true);
    try {
      const res = await api(path, body);
      toast(res.overlap_warning ? `${msg} (overlap warning flagged)` : msg);
      reset();
      await load();
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function decide(kind: string, id: string, decision: string) {
    setBusy(true);
    try {
      await api(`admin/pe/${kind}-decide`, { id, decision });
      toast(`Record ${decision}d`);
      await load();
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('admin/pe/settings', {
        cpi_multiplier_bps: Math.round(Number(cfgForm.cpi_multiplier_pct) * 100),
        max_move_bps: Math.round(Number(cfgForm.max_move_pct) * 100),
        enable_cpi: cfgForm.enable_cpi,
        enable_demand_supply: cfgForm.enable_demand_supply,
        enable_sentiment: cfgForm.enable_sentiment,
        enable_events: cfgForm.enable_events,
        schedule_mode: cfgForm.schedule_mode,
        publish_time: cfgForm.publish_time,
      });
      toast('Price Engine settings saved (new version created)');
      setCfgForm(null);
      await load();
    } catch (e: any) {
      toast(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  if (loading || !data) return <div className="loading"><span className="spinner" /> Loading Price Engine…</div>;

  const filtered = data.companies.filter((c: any) => `${c.symbol} ${c.name}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div>
      <div className="stats four">
        <div className="stat panel"><div className="stat-label"><Layers size={18} /> Listed companies</div><div className="stat-value">{data.summary.total_companies}</div><span className="muted">Config v{data.config.version}</span></div>
        <div className="stat panel"><div className="stat-label"><CheckCircle2 size={18} /> Published values</div><div className="stat-value">{data.summary.published_count}</div><span className="muted">Period {data.current_period}</span></div>
        <div className="stat panel"><div className="stat-label"><Clock size={18} /> Next scheduled</div><div className="stat-value" style={{ fontSize: '1.05rem' }}>{data.next_scheduled}</div><span className="muted">Last: {stamp(data.last_calc_time)}</span></div>
        <div className="stat panel"><div className="stat-label"><AlertCircle size={18} /> Open alerts</div><div className="stat-value">{data.summary.open_alerts}</div><span className="muted">{data.summary.pending_inputs} pending inputs</span></div>
      </div>

      <div className="filters" style={{ justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <div className="tabs" role="group">
          {['Overview', 'Detail', 'Inputs', 'Alerts', 'Settings'].map((t) => (
            <button type="button" key={t} className={tab === t ? 'selected' : ''} onClick={() => setTab(t)}>
              {t === 'Detail' ? 'Company detail' : t === 'Alerts' ? `Alerts (${data.summary.open_alerts})` : t}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn secondary" onClick={load} disabled={busy}><RefreshCw size={15} /> Refresh</button>
          <button className="btn primary" onClick={() => calculate()} disabled={busy}><Activity size={15} /> Calculate all</button>
        </div>
      </div>

      {tab === 'Overview' && (
        <section className="panel">
          <div className="panel-head">
            <h2>Reference Value vs. Market LTP</h2>
            <div className="search"><Search size={17} /><input placeholder="Search company…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Company</th>
                  <th className="right">Prev FV</th>
                  <th className="right">Current FV</th>
                  <th className="right">LTP</th>
                  <th className="right">Diff (LTP−FV)</th>
                  <th className="right">CPI</th>
                  <th className="right">D/S</th>
                  <th className="right">Sent.</th>
                  <th className="right">Event</th>
                  <th className="right">Total</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c: any) => {
                  const lc = c.latest_calc;
                  return (
                    <tr key={c.symbol}>
                      <td><button className="text-btn" onClick={() => openDetail(c.symbol)}><b>{c.symbol}</b> <span className="muted" style={{ fontSize: 12 }}>{c.name}</span></button></td>
                      <td className="right mono">{money(c.prev_fv)}</td>
                      <td className="right mono"><b>{money(c.current_fv)}</b></td>
                      <td className="right mono">{money(c.ltp)}</td>
                      <td className={`right mono ${c.diff >= 0 ? 'up' : 'down'}`}>{c.diff >= 0 ? '+' : ''}{(c.diff / 100).toFixed(2)} ({c.deviation_pct >= 0 ? '+' : ''}{c.deviation_pct.toFixed(1)}%)</td>
                      <td className="right mono">{lc ? bpsFmt(lc.fundamental_bps) : '—'}</td>
                      <td className="right mono">{lc ? bpsFmt(lc.ds_bps) : `${c.buy_qty}/${c.sell_qty}`}</td>
                      <td className="right mono">{lc ? bpsFmt(lc.sentiment_bps) : '—'}</td>
                      <td className="right mono">{lc ? bpsFmt(lc.event_bps) : '—'}</td>
                      <td className={`right mono ${lc && lc.total_bps >= 0 ? 'up' : 'down'}`}>{lc ? bpsFmt(lc.total_bps) : '—'}</td>
                      <td><span className={`badge ${toneFor(lc?.status || 'pending')}`}>{lc?.status || 'Not run'}</span></td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn secondary" style={{ padding: '4px 9px', fontSize: 12 }} disabled={busy} onClick={() => calculate(c.symbol)}>Calc</button>
                        {lc?.status === 'calculated' && (
                          <button className="btn primary" style={{ padding: '4px 9px', fontSize: 12 }} disabled={busy} onClick={() => publish(lc.id)}>Publish</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'Detail' && (
        <div className="grid-market">
          <div className="main-col">
            <section className="panel">
              <div className="panel-head">
                <h2>Company calculation breakdown</h2>
                <select value={selectedSym} onChange={(e) => openDetail(e.target.value)} style={{ maxWidth: 240 }}>
                  <option value="">Select company…</option>
                  {data.companies.map((c: any) => <option key={c.symbol} value={c.symbol}>{c.symbol} — {c.name}</option>)}
                </select>
              </div>
              {!detail ? (
                <div className="empty"><BarChart3 size={24} /><span>Select a company to inspect its calculation breakdown.</span></div>
              ) : (() => {
                const lc = detail.history?.[0];
                return (
                  <>
                    <div className="stats three" style={{ marginBottom: 14 }}>
                      <div className="stat panel"><div className="stat-label">LTP (market)</div><div className="stat-value">{money(detail.share.price)}</div><span className="muted">Prev close: {money(detail.share.previous)}</span></div>
                      <div className="stat panel"><div className="stat-label">Fundamental Value</div><div className="stat-value">{money(lc?.published_value ?? lc?.final_value ?? detail.share.opening)}</div><span className="muted">{lc?.status || 'Opening'}</span></div>
                      <div className="stat panel"><div className="stat-label">Open order book</div><div className="stat-value">{detail.order_book?.buy_qty || 0} / {detail.order_book?.sell_qty || 0}</div><span className="muted">Buy / Sell open qty</span></div>
                    </div>
                    {lc ? (
                      <div style={{ display: 'grid', gap: 6, marginBottom: 16 }}>
                        <div className="metric-row">Previous Fundamental Value<strong>{money(lc.prev_fundamental)}</strong></div>
                        <div className="metric-row">CPI ({lc.previous_cpi ?? '—'} → {lc.current_cpi ?? '—'})<strong className={lc.fundamental_bps >= 0 ? 'up' : 'down'}>{bpsFmt(lc.fundamental_bps)}</strong></div>
                        <div className="metric-row">Demand / Supply (ratio {lc.ds_ratio ?? '—'})<strong className={lc.ds_bps >= 0 ? 'up' : 'down'}>{bpsFmt(lc.ds_bps)}</strong></div>
                        <div className="metric-row">Sentiment ({lc.sentiment_category || 'None'})<strong className={lc.sentiment_bps >= 0 ? 'up' : 'down'}>{bpsFmt(lc.sentiment_bps)}</strong></div>
                        <div className="metric-row">Corporate Events ({lc.events?.length || 0})<strong className={lc.event_bps >= 0 ? 'up' : 'down'}>{bpsFmt(lc.event_bps)}</strong></div>
                        <div className="metric-row"><b>Total Return</b><strong className={lc.total_bps >= 0 ? 'up' : 'down'}>{bpsFmt(lc.total_bps)}</strong></div>
                        <div className="metric-row">Raw Calculated Value<strong>{money(lc.raw_value)}</strong></div>
                        <div className="metric-row">Movement Limit (±{(lc.limit_bps / 100).toFixed(2)}%)<strong>{lc.limit_applied ? 'Applied' : 'Not hit'}</strong></div>
                        <div className="metric-row"><b>Final Value</b><strong>{money(lc.final_value)}</strong></div>
                        <div className="metric-row">Deviation (LTP − FV)<strong>{money(lc.price_diff)} ({lc.deviation_pct ?? 0}%)</strong></div>
                        <div className="metric-row">Formula Config<strong>v{lc.config_version} · {lc.reason}</strong></div>
                        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                          <button className="btn secondary" disabled={busy} onClick={() => calculate(detail.share.symbol)}>Recalculate</button>
                          {lc.status === 'calculated' && <button className="btn primary" disabled={busy} onClick={() => publish(lc.id)}>Publish Official Value</button>}
                        </div>
                      </div>
                    ) : (
                      <button className="btn primary" disabled={busy} onClick={() => calculate(detail.share.symbol)}>Run first calculation</button>
                    )}
                    <h3 style={{ marginTop: 18 }}>Immutable calculation history</h3>
                    <div className="table-scroll">
                      <table>
                        <thead><tr><th>Ver</th><th>Period</th><th>Prev FV</th><th>Total</th><th>Raw</th><th>Final</th><th>Status</th><th>Time</th></tr></thead>
                        <tbody>
                          {(detail.history || []).map((h: any) => (
                            <tr key={h.id}>
                              <td className="mono">v{h.version}</td>
                              <td>{h.period}</td>
                              <td className="mono">{money(h.prev_fundamental)}</td>
                              <td className={`mono ${h.total_bps >= 0 ? 'up' : 'down'}`}>{bpsFmt(h.total_bps)}</td>
                              <td className="mono">{money(h.raw_value)}</td>
                              <td className="mono"><b>{money(h.published_value ?? h.final_value)}</b></td>
                              <td><span className={`badge ${toneFor(h.status)}`}>{h.status}</span></td>
                              <td>{stamp(h.created_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })()}
            </section>
          </div>
          <aside className="side-col">
            <section className="panel">
              <h2>Company alerts</h2>
              {!(detail?.alerts?.length) ? <div className="empty"><Shield size={20} /><span>No alerts for this company</span></div> : detail.alerts.map((a: any) => (
                <div className="audit-row" key={a.id}><AlertCircle size={16} /><div><b>{a.code}</b><span>{a.message}</span></div></div>
              ))}
            </section>
          </aside>
        </div>
      )}

      {tab === 'Inputs' && (
        <div className="grid-market">
          <section className="panel">
            <div className="panel-head">
              <h2>Add approved input</h2>
              <div className="tabs">
                {['CPI', 'Sentiment', 'Event'].map((t) => (
                  <button key={t} type="button" className={inputType === t ? 'selected' : ''} onClick={() => setInputType(t)}>{t}</button>
                ))}
              </div>
            </div>
            {inputType === 'CPI' && (
              <form className="form-stack" onSubmit={(e) => { e.preventDefault(); submitInput('admin/pe/cpi', cpiForm, 'CPI recorded', () => setCpiForm({ ...cpiForm, cpi_value: '', rating: '', notes: '' })); }}>
                <label className="field"><span>Company</span><select value={cpiForm.symbol} onChange={(e) => setCpiForm({ ...cpiForm, symbol: e.target.value })}>{data.companies.map((c: any) => <option key={c.symbol} value={c.symbol}>{c.symbol} — {c.name}</option>)}</select></label>
                <div className="two-fields">
                  <label className="field"><span>CPI Score (0–1000)</span><input type="number" step="0.01" min="0" max="1000" required value={cpiForm.cpi_value} onChange={(e) => setCpiForm({ ...cpiForm, cpi_value: e.target.value })} /></label>
                  <label className="field"><span>Period (YYYY-MM)</span><input required value={cpiForm.period} onChange={(e) => setCpiForm({ ...cpiForm, period: e.target.value })} /></label>
                </div>
                <label className="field"><span>Rating (optional)</span><input placeholder="e.g. A+, Strong" value={cpiForm.rating} onChange={(e) => setCpiForm({ ...cpiForm, rating: e.target.value })} /></label>
                <label className="field"><span>Notes</span><textarea rows={2} value={cpiForm.notes} onChange={(e) => setCpiForm({ ...cpiForm, notes: e.target.value })} /></label>
                <label className="switch-row"><span>Approve immediately</span><input type="checkbox" checked={cpiForm.auto_approve} onChange={(e) => setCpiForm({ ...cpiForm, auto_approve: e.target.checked })} /><i /></label>
                <button className="btn primary" disabled={busy}><Plus size={15} /> Save CPI record</button>
              </form>
            )}
            {inputType === 'Sentiment' && (
              <form className="form-stack" onSubmit={(e) => { e.preventDefault(); submitInput('admin/pe/sentiment', sentForm, 'Sentiment recorded', () => setSentForm({ ...sentForm, reason: '' })); }}>
                <label className="field"><span>Company</span><select value={sentForm.symbol} onChange={(e) => setSentForm({ ...sentForm, symbol: e.target.value })}>{data.companies.map((c: any) => <option key={c.symbol} value={c.symbol}>{c.symbol} — {c.name}</option>)}</select></label>
                <div className="two-fields">
                  <label className="field"><span>Sentiment</span><select value={sentForm.category} onChange={(e) => setSentForm({ ...sentForm, category: e.target.value })}>{Object.keys(data.config.sentiment_values).map((k) => <option key={k} value={k}>{k} ({bpsFmt(data.config.sentiment_values[k])})</option>)}</select></label>
                  <label className="field"><span>Period</span><input required value={sentForm.period} onChange={(e) => setSentForm({ ...sentForm, period: e.target.value })} /></label>
                </div>
                <label className="field"><span>Reason</span><textarea rows={2} required value={sentForm.reason} onChange={(e) => setSentForm({ ...sentForm, reason: e.target.value })} /></label>
                <label className="switch-row"><span>Approve immediately</span><input type="checkbox" checked={sentForm.auto_approve} onChange={(e) => setSentForm({ ...sentForm, auto_approve: e.target.checked })} /><i /></label>
                <button className="btn primary" disabled={busy}><Plus size={15} /> Save sentiment</button>
              </form>
            )}
            {inputType === 'Event' && (
              <form className="form-stack" onSubmit={(e) => { e.preventDefault(); submitInput('admin/pe/event', evtForm, 'Corporate event recorded', () => setEvtForm({ ...evtForm, title: '', description: '', evidence: '', expiry_date: '' })); }}>
                <label className="field"><span>Company</span><select value={evtForm.symbol} onChange={(e) => setEvtForm({ ...evtForm, symbol: e.target.value })}>{data.companies.map((c: any) => <option key={c.symbol} value={c.symbol}>{c.symbol} — {c.name}</option>)}</select></label>
                <label className="field"><span>Event title</span><input required value={evtForm.title} onChange={(e) => setEvtForm({ ...evtForm, title: e.target.value })} /></label>
                <div className="two-fields">
                  <label className="field"><span>Impact level</span><select value={evtForm.impact_level} onChange={(e) => setEvtForm({ ...evtForm, impact_level: e.target.value })}>{Object.keys(data.config.event_values).map((k) => <option key={k} value={k}>{k} ({bpsFmt(data.config.event_values[k])})</option>)}</select></label>
                  <label className="field"><span>Period</span><input required value={evtForm.period} onChange={(e) => setEvtForm({ ...evtForm, period: e.target.value })} /></label>
                </div>
                <label className="field"><span>Expiry date (optional)</span><input type="date" value={evtForm.expiry_date} onChange={(e) => setEvtForm({ ...evtForm, expiry_date: e.target.value })} /></label>
                <label className="field"><span>Description / evidence</span><textarea rows={2} value={evtForm.description} onChange={(e) => setEvtForm({ ...evtForm, description: e.target.value })} /></label>
                <label className="switch-row"><span>Approve immediately</span><input type="checkbox" checked={evtForm.auto_approve} onChange={(e) => setEvtForm({ ...evtForm, auto_approve: e.target.checked })} /><i /></label>
                <button className="btn primary" disabled={busy}><Plus size={15} /> Save event</button>
              </form>
            )}
          </section>

          <aside className="side-col">
            <section className="panel">
              <h2>Recent {inputType} records</h2>
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Company</th><th>Value</th><th>Status</th><th /></tr></thead>
                  <tbody>
                    {(inputType === 'CPI' ? data.cpi_records : inputType === 'Sentiment' ? data.sentiments : data.events).slice(0, 20).map((r: any) => (
                      <tr key={r.id}>
                        <td><b>{r.symbol}</b><div className="muted" style={{ fontSize: 11 }}>{r.period}</div></td>
                        <td>{inputType === 'CPI' ? r.cpi_value : inputType === 'Sentiment' ? r.category : r.title}</td>
                        <td><span className={`badge ${toneFor(r.status)}`}>{r.status}</span></td>
                        <td>
                          {r.status === 'pending' && (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button className="icon-btn" title="Approve" onClick={() => decide(inputType === 'CPI' ? 'cpi' : inputType === 'Sentiment' ? 'sentiment' : 'event', r.id, 'approve')}><Check size={15} /></button>
                              <button className="icon-btn" title="Reject" onClick={() => decide(inputType === 'CPI' ? 'cpi' : inputType === 'Sentiment' ? 'sentiment' : 'event', r.id, 'reject')}><X size={15} /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </aside>
        </div>
      )}

      {tab === 'Alerts' && (
        <div className="grid-market">
          <section className="panel">
            <h2>Price Engine alerts</h2>
            {!data.alerts.length ? <div className="empty"><CheckCircle2 size={22} /><span>No alerts</span></div> : (
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Severity</th><th>Company</th><th>Message</th><th>Time</th><th /></tr></thead>
                  <tbody>
                    {data.alerts.map((a: any) => (
                      <tr key={a.id}>
                        <td><span className={`badge ${a.severity === 'error' ? 'negative' : a.severity === 'warning' ? 'warning' : 'neutral'}`}>{a.severity}</span></td>
                        <td><b>{a.symbol || 'ALL'}</b></td>
                        <td>{a.message}</td>
                        <td>{stamp(a.created_at)}</td>
                        <td>{!a.acknowledged && <button className="btn secondary" style={{ padding: '3px 8px', fontSize: 11 }} onClick={async () => { await api('admin/pe/alert-ack', { id: a.id }); load(); }}>Ack</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <aside className="side-col">
            <section className="panel">
              <h2>Audit trail</h2>
              {data.logs.slice(0, 15).map((l: any) => (
                <div className="audit-row" key={l.id}><FileText size={15} /><div><b>{l.action}</b><span>{l.object} · {l.details}</span></div><small>{stamp(l.created_at)}</small></div>
              ))}
            </section>
          </aside>
        </div>
      )}

      {tab === 'Settings' && cfgForm && (
        <form onSubmit={saveSettings} className="settings-grid">
          <section className="panel">
            <h2>Formula & limits (v{data.config.version})</h2>
            <div className="form-stack">
              <label className="field"><span>CPI multiplier (% per point)</span><input type="number" step="0.05" min="0" max="10" value={cfgForm.cpi_multiplier_pct} onChange={(e) => setCfgForm({ ...cfgForm, cpi_multiplier_pct: e.target.value })} /></label>
              <label className="field"><span>Max movement limit (±%)</span><input type="number" step="0.5" min="0.5" max="100" value={cfgForm.max_move_pct} onChange={(e) => setCfgForm({ ...cfgForm, max_move_pct: e.target.value })} /></label>
              <label className="field"><span>Schedule mode</span><select value={cfgForm.schedule_mode} onChange={(e) => setCfgForm({ ...cfgForm, schedule_mode: e.target.value })}><option value="weekly_friday">Weekly (Friday)</option><option value="daily">Daily</option><option value="manual">Manual only</option></select></label>
              <label className="field"><span>Publish time (IST)</span><input type="time" value={cfgForm.publish_time} onChange={(e) => setCfgForm({ ...cfgForm, publish_time: e.target.value })} /></label>
            </div>
          </section>
          <section className="panel">
            <h2>Active components</h2>
            <div className="form-stack">
              <label className="switch-row"><span>Company Performance (CPI)</span><input type="checkbox" checked={cfgForm.enable_cpi} onChange={(e) => setCfgForm({ ...cfgForm, enable_cpi: e.target.checked })} /><i /></label>
              <label className="switch-row"><span>Demand & Supply</span><input type="checkbox" checked={cfgForm.enable_demand_supply} onChange={(e) => setCfgForm({ ...cfgForm, enable_demand_supply: e.target.checked })} /><i /></label>
              <label className="switch-row"><span>Market Sentiment</span><input type="checkbox" checked={cfgForm.enable_sentiment} onChange={(e) => setCfgForm({ ...cfgForm, enable_sentiment: e.target.checked })} /><i /></label>
              <label className="switch-row"><span>Corporate Events</span><input type="checkbox" checked={cfgForm.enable_events} onChange={(e) => setCfgForm({ ...cfgForm, enable_events: e.target.checked })} /><i /></label>
              <button className="btn primary" disabled={busy}>Save new config version</button>
            </div>
          </section>
        </form>
      )}
    </div>
  );
}
