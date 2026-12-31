// @ts-nocheck
'use client';
import React, { useState, useEffect, useMemo } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, Trophy, TrendingUp, TrendingDown, BarChart3, Home, Activity, Shield } from 'lucide-react';
import './campus-view.css';

const f = (n, d = 2) => (Number(n || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n) => `${n >= 0 ? '+' : ''}${Number(n || 0).toFixed(2)}%`;
const chg = (s) => (s && s.previous ? (100 * (s.price - s.previous)) / s.previous : 0);
const shareLabel = (s) => s?.name || (s?.class != null ? `Class ${s.class}` : s?.symbol || '');

const RATING_TONE = (r) => {
  if (!r) return 'neutral';
  if (r.startsWith('AAA') || r === 'AA') return 'pos';
  if (r.startsWith('A') || r === 'BBB') return 'good';
  if (r.startsWith('B')) return 'warn';
  return 'neg';
};

function HeroGraph({ data, positive }) {
  if (!data || data.length < 2) {
    return <div className="cv-chart-empty">Waiting for valuation history…</div>;
  }
  const W = 720, H = 260, pad = 20, axis = 64, pw = W - axis - 14, ph = H - 48;
  const vals = data.map((d) => Number(d.price));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const spread = hi - lo || hi * 0.06 || 100;
  lo -= spread * 0.14;
  hi += spread * 0.14;
  const x = (i) => axis + (i / (data.length - 1)) * pw;
  const y = (v) => pad + (ph * (hi - v)) / (hi - lo);
  const pts = data.map((d, i) => `${x(i).toFixed(1)},${y(d.price).toFixed(1)}`).join(' ');
  const color = positive ? '#21d69c' : '#ff647f';
  const area = `M${pts.replace(/ /g, ' L')} L${x(data.length - 1)},${pad + ph} L${x(0)},${pad + ph} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="cv-svg" preserveAspectRatio="none" role="img" aria-label="Share price trend">
      <defs>
        <linearGradient id="cv-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3, 4].map((i) => {
        const py = pad + (ph * i) / 4;
        return (
          <g key={i}>
            <line x1={axis} x2={W - 14} y1={py} y2={py} stroke="#1f3432" strokeDasharray="3 5" />
            <text x={axis - 8} y={py + 4} textAnchor="end" className="cv-axis-label">
              {f(hi - ((hi - lo) * i) / 4, 0)}
            </text>
          </g>
        );
      })}
      <path d={area} fill="url(#cv-grad)" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(data.length - 1)} cy={y(vals[vals.length - 1])} r="5.5" fill={color} stroke="#071210" strokeWidth="2.5" />
    </svg>
  );
}

export default function CampusView({ m, api, nav, onTable }) {
  const shares = m.shares || [];
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [tickKey, setTickKey] = useState(0);
  const [traders, setTraders] = useState([]);
  const [breakdown, setBreakdown] = useState(null);

  const active = shares[index % Math.max(1, shares.length)];

  useEffect(() => {
    let live = true;
    const load = () => api('leaderboard?period=monthly').then((r) => live && setTraders(r.slice(0, 5))).catch(() => {});
    load();
    const timer = setInterval(load, 30000);
    return () => { live = false; clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!active?.symbol) return;
    let live = true;
    api(`shares/${active.symbol}/breakdown`).then((r) => live && setBreakdown(r)).catch(() => live && setBreakdown(null));
    return () => { live = false; };
  }, [active?.symbol]);

  useEffect(() => {
    if (paused || shares.length < 2) return;
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % shares.length);
      setTickKey((k) => k + 1);
    }, 10000);
    return () => clearInterval(id);
  }, [paused, shares.length]);

  const move = (delta) => {
    if (!shares.length) return;
    setIndex((i) => (i + delta + shares.length) % shares.length);
    setTickKey((k) => k + 1);
  };

  const chartData = useMemo(() => {
    if (!active) return [];
    const h = (m.history || []).filter((x) => x.symbol === active.symbol).slice(-30).map((x) => ({ price: x.price, time: x.created_at }));
    if (h.length < 2) {
      return [
        { price: active.previous || active.price, time: new Date(Date.now() - 86400000).toISOString() },
        { price: active.price, time: active.updated_at || new Date().toISOString() },
      ];
    }
    return h;
  }, [m.history, active?.symbol, active?.price, active?.previous]);

  const gainers = useMemo(() => [...shares].sort((a, b) => chg(b) - chg(a)).slice(0, 4), [shares]);
  const losers = useMemo(() => [...shares].sort((a, b) => chg(a) - chg(b)).slice(0, 4), [shares]);
  const advancing = shares.filter((s) => chg(s) > 0).length;
  const declining = shares.filter((s) => chg(s) < 0).length;
  const unchanged = shares.length - advancing - declining;

  const latest = breakdown?.latest;
  const circuitLow = active ? Math.max(100, Math.round((active.previous || active.price) * 0.9)) : 0;
  const circuitHigh = active ? Math.round((active.previous || active.price) * 1.1) : 0;
  const delta = chg(active);

  return (
    <div className="cv-root">
      <header className="cv-header">
        <div className="cv-brand">
          <div className="cv-mark"><i /><i /><i /></div>
          <div>
            <strong>CCX<span>.</span> CAMPUS VIEW</strong>
            <small>{m.status === 'open' ? 'MARKET OPEN' : m.status === 'paused' ? 'TRADING PAUSED' : 'MARKET CLOSED'}</small>
          </div>
        </div>
        <div className="cv-controls">
          <span className="cv-counter">{shares.length ? `${(index % shares.length) + 1} / ${shares.length}` : '0 / 0'} · 10s cycle</span>
          <button onClick={() => move(-1)} aria-label="Previous share"><ChevronLeft size={18} /></button>
          <button onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Resume cycle' : 'Pause cycle'}>
            {paused ? <Play size={16} /> : <Pause size={16} />}
          </button>
          <button onClick={() => move(1)} aria-label="Next share"><ChevronRight size={18} /></button>
          <button className="cv-btn" onClick={onTable}><BarChart3 size={15} /> Market table</button>
          <button className="cv-btn" onClick={() => nav('home')}><Home size={15} /> Home</button>
        </div>
      </header>

      <div className="cv-progress-wrap">
        {!paused && shares.length > 0 && <div key={tickKey} className="cv-progress-bar" />}
      </div>

      <main className="cv-grid">
        <section className="cv-hero" key={active?.symbol || 'empty'}>
          {!active ? (
            <div className="cv-chart-empty">Connecting to exchange…</div>
          ) : (
            <>
              <div className="cv-hero-top">
                <div>
                  <div className="cv-hero-eyebrow">
                    <span className="cv-symbol">{active.symbol}</span>
                    {active.rating && (
                      <span className={`cv-rating ${RATING_TONE(active.rating)}`}>
                        <Shield size={13} /> {active.rating}
                      </span>
                    )}
                    {active.halted === 1 && <span className="cv-rating neg">HALTED</span>}
                  </div>
                  <h1>{shareLabel(active)}</h1>
                  {active.cpi != null && (
                    <div className="cv-cpi-line">
                      CPI <b>{Number(active.cpi).toFixed(2)}</b> / 100
                    </div>
                  )}
                </div>
                <div className="cv-price-block">
                  <span className="cv-price">₹{f(active.price)}</span>
                  <span className={`cv-chg ${delta >= 0 ? 'up' : 'down'}`}>
                    {delta >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />} {pct(delta)}
                  </span>
                  <small>LTP ₹{f(active.ltp || active.price)} · Band ₹{f(circuitLow)}–₹{f(circuitHigh)}</small>
                </div>
              </div>

              <div className="cv-chart-box">
                <HeroGraph data={chartData} positive={delta >= 0} />
              </div>

              <div className="cv-factors">
                <div>
                  <span>Fundamental (FR)</span>
                  <b className={Number(latest?.fr_pct || 0) >= 0 ? 'up' : 'down'}>{pct(latest?.fr_pct || 0)}</b>
                </div>
                <div>
                  <span>Demand / Supply (DS)</span>
                  <b className={Number(latest?.ds_pct || 0) >= 0 ? 'up' : 'down'}>{pct(latest?.ds_pct || 0)}</b>
                </div>
                <div>
                  <span>Sentiment (MS)</span>
                  <b className={Number(latest?.ms_pct || 0) >= 0 ? 'up' : 'down'}>{pct(latest?.ms_pct || 0)}</b>
                </div>
                <div>
                  <span>Corporate Event (CE)</span>
                  <b className={Number(latest?.ce_pct || 0) >= 0 ? 'up' : 'down'}>{pct(latest?.ce_pct || 0)}</b>
                </div>
              </div>

              <div className="cv-dots">
                {shares.map((s, i) => (
                  <button
                    key={s.symbol}
                    className={i === index % shares.length ? 'active' : ''}
                    onClick={() => { setIndex(i); setTickKey((k) => k + 1); }}
                    title={s.symbol}
                  >
                    {s.symbol}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>

        <aside className="cv-side">
          <div className="cv-card">
            <h3><Activity size={16} /> Market breadth</h3>
            <div className="cv-breadth">
              <i style={{ width: `${shares.length ? (advancing / shares.length) * 100 : 0}%` }}>{advancing || ''}</i>
              <i className="neg" style={{ width: `${shares.length ? (declining / shares.length) * 100 : 0}%` }}>{declining || ''}</i>
              {unchanged > 0 && <i className="flat" style={{ width: `${(unchanged / shares.length) * 100}%` }}>{unchanged}</i>}
            </div>
            <div className="cv-breadth-legend">
              <span className="up">{advancing} Advancing</span>
              <span className="down">{declining} Declining</span>
              <span>{unchanged} Flat</span>
            </div>
          </div>

          <div className="cv-card">
            <h3><Trophy size={16} /> Top traders</h3>
            {traders.length ? traders.map((t, i) => (
              <div className="cv-row" key={t.alias}>
                <span><b>#{i + 1}</b> {t.alias}</span>
                <strong className={t.return_pct >= 0 ? 'up' : 'down'}>{pct(t.return_pct)}</strong>
              </div>
            )) : <div className="cv-empty-row">No settled trades yet this month.</div>}
          </div>

          <div className="cv-card">
            <h3><TrendingUp size={16} /> Top gainers</h3>
            {gainers.map((s) => (
              <div className="cv-row" key={s.symbol}>
                <span><b>{s.symbol}</b> {shareLabel(s)}</span>
                <strong className={chg(s) >= 0 ? 'up' : 'down'}>{pct(chg(s))}</strong>
              </div>
            ))}
          </div>

          <div className="cv-card">
            <h3><TrendingDown size={16} /> Top losers</h3>
            {losers.map((s) => (
              <div className="cv-row" key={s.symbol}>
                <span><b>{s.symbol}</b> {shareLabel(s)}</span>
                <strong className={chg(s) >= 0 ? 'up' : 'down'}>{pct(chg(s))}</strong>
              </div>
            ))}
          </div>
        </aside>
      </main>

      <div className="cv-ticker">
        <div className="cv-ticker-track">
          {[...shares, ...shares].map((s, i) => (
            <button key={i} onClick={() => { setIndex(i % Math.max(1, shares.length)); setTickKey((k) => k + 1); }}>
              <b>{s.symbol}</b>
              {s.rating && <span className={`cv-mini-rating ${RATING_TONE(s.rating)}`}>{s.rating}</span>}
              <span>₹{f(s.price)}</span>
              <strong className={chg(s) >= 0 ? 'up' : 'down'}>{pct(chg(s))}</strong>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
