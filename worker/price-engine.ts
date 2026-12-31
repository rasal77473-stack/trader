// Pure, deterministic decimal/basis-point Price Engine core for CSM / CCX.
// Zero floating-point drift for financial values:
// - Monetary values: integer paise (100 = ₹1.00)
// - Adjustments: integer basis points (100 bps = 1.00%, 50 bps = 0.50%)
// - Fundamental Value is NEVER written over Last Traded Price (LTP).

export const DEFAULT_DS_BANDS = [
  { min: 2.0, inclusive: false, bps: 200, label: 'Above 2.00' },
  { min: 1.5, inclusive: true, bps: 150, label: '1.50 to 2.00' },
  { min: 1.1, inclusive: true, bps: 50, label: '1.10 to below 1.50' },
  { min: 0.9, inclusive: true, bps: 0, label: '0.90 to below 1.10' },
  { min: 0.67, inclusive: true, bps: -50, label: '0.67 to below 0.90' },
  { min: 0.5, inclusive: true, bps: -150, label: '0.50 to below 0.67' },
  { min: null, inclusive: false, bps: -200, label: 'Below 0.50' },
];

export const DEFAULT_SENTIMENT_VALUES: Record<string, number> = {
  'Extremely Positive': 100,
  Positive: 50,
  Neutral: 0,
  Negative: -50,
  'Extremely Negative': -100,
};

export const DEFAULT_EVENT_VALUES: Record<string, number> = {
  'Major Positive': 200,
  'Moderate Positive': 100,
  'Minor Positive': 50,
  'No Impact': 0,
  'Minor Negative': -50,
  'Moderate Negative': -100,
  'Major Negative': -200,
};

export const DEFAULT_PE_CONFIG = {
  version: 1,
  cpi_multiplier_bps: 50, // 0.50% per CPI point
  max_move_bps: 1000, // ±10.00%
  enable_cpi: 1,
  enable_demand_supply: 1,
  enable_sentiment: 1,
  enable_events: 1,
  schedule_mode: 'weekly_friday',
  publish_time: '16:00',
  ds_bands: DEFAULT_DS_BANDS,
  sentiment_values: DEFAULT_SENTIMENT_VALUES,
  event_values: DEFAULT_EVENT_VALUES,
};

/** Exact integer half-away-from-zero rounding for BigInt numerator / denominator */
function divRoundBigInt(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new Error('Division by zero');
  const neg = (num < 0n) !== (den < 0n);
  const a = num < 0n ? -num : num;
  const b = den < 0n ? -den : den;
  const q = a / b;
  const r = a % b;
  const rounded = r * 2n >= b ? q + 1n : q;
  return neg ? -rounded : rounded;
}

/** Parse a decimal string/number into scaled integer cents (×100) without float drift */
export function toScaled100(value: number | string | null | undefined): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const [intPart, fracPart = ''] = (neg ? s.slice(1) : s).split('.');
  const frac2 = (fracPart + '00').slice(0, 2);
  let scaled = BigInt(intPart) * 100n + BigInt(frac2);
  if (fracPart.length > 2 && Number(fracPart[2]) >= 5) scaled += 1n;
  return neg ? -scaled : scaled;
}

/** Apply basis-point adjustment to an integer paise value with exact rounding */
export function applyBps(valuePaise: number, bps: number): number {
  const result = divRoundBigInt(BigInt(Math.round(valuePaise)) * BigInt(10000 + Math.round(bps)), 10000n);
  return Number(result);
}

/** Compute Demand/Supply adjustment (bps) and exact ratio from open order quantities */
export function computeDemandSupply(
  buyQty: number,
  sellQty: number,
  bands: Array<{ min: number | null; inclusive: boolean; bps: number; label: string }> = DEFAULT_DS_BANDS
): { buyQty: number; sellQty: number; ratio: number | null; bps: number; alert: string | null } {
  const b = Math.max(0, Math.floor(Number(buyQty || 0)));
  const s = Math.max(0, Math.floor(Number(sellQty || 0)));

  if (b === 0 && s === 0) {
    return { buyQty: 0, sellQty: 0, ratio: null, bps: 0, alert: null };
  }
  const sorted = [...bands].sort((x, y) => (y.min ?? -Infinity) - (x.min ?? -Infinity));
  const maxPos = Math.max(...sorted.map((x) => x.bps));
  const maxNeg = Math.min(...sorted.map((x) => x.bps));

  if (b > 0 && s === 0) {
    return { buyQty: b, sellQty: 0, ratio: null, bps: maxPos, alert: `Buy orders (${b}) with zero open sell orders` };
  }
  if (b === 0 && s > 0) {
    return { buyQty: 0, sellQty: s, ratio: 0, bps: maxNeg, alert: `Sell orders (${s}) with zero open buy orders` };
  }

  // Compute ratio scaled to 4 decimal places cleanly
  const ratioScaled = Number(divRoundBigInt(BigInt(b) * 10000n, BigInt(s)));
  const ratio = ratioScaled / 10000;

  let bps = 0;
  for (const band of sorted) {
    if (band.min === null) {
      bps = band.bps;
      break;
    }
    if (band.inclusive ? ratio >= band.min : ratio > band.min) {
      bps = band.bps;
      break;
    }
  }

  let alert: string | null = null;
  if (ratio >= 3) alert = `Unusually high demand/supply ratio (${ratio.toFixed(2)})`;
  else if (ratio <= 0.33) alert = `Unusually low demand/supply ratio (${ratio.toFixed(2)})`;

  return { buyQty: b, sellQty: s, ratio, bps, alert };
}

export interface EventInput {
  id: string;
  title: string;
  impact_level: string;
  adjustment_bps: number;
  status: string;
  effective_date: string;
  expiry_date?: string | null;
  period?: string;
}

export interface SentimentInput {
  id: string;
  category: string;
  adjustment_bps: number;
  status: string;
  effective_date: string;
  period?: string;
}

export interface PriceEngineInput {
  symbol: string;
  period: string;
  today: string; // YYYY-MM-DD
  prevFundamental: number | null | undefined; // paise
  ltp: number; // paise (read-only!)
  currentCpi: number | string | null | undefined;
  previousCpi: number | string | null | undefined;
  cpiRating?: string;
  buyQty: number;
  sellQty: number;
  sentiment: SentimentInput | null | undefined;
  events: EventInput[];
  appliedEventIds?: string[]; // prevent duplicate application
  config?: typeof DEFAULT_PE_CONFIG;
}

export interface PriceEngineAlert {
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
}

export function calculateFundamentalValue(input: PriceEngineInput) {
  const cfg = { ...DEFAULT_PE_CONFIG, ...(input.config || {}) };
  const alerts: PriceEngineAlert[] = [];
  const prev = input.prevFundamental;
  const ltp = Number(input.ltp || 0);

  if (prev === null || prev === undefined || !Number.isFinite(Number(prev)) || Number(prev) <= 0) {
    alerts.push({ severity: 'error', code: 'MISSING_PREV_VALUATION', message: `Missing previous Fundamental Value for ${input.symbol}` });
    return {
      symbol: input.symbol,
      period: input.period,
      status: 'incomplete' as const,
      reason: 'Missing previous Fundamental Value',
      prev_fundamental: null,
      current_cpi: input.currentCpi ?? null,
      previous_cpi: input.previousCpi ?? null,
      cpi_rating: input.cpiRating || '',
      fundamental_bps: 0,
      buy_qty: Math.max(0, Math.floor(Number(input.buyQty || 0))),
      sell_qty: Math.max(0, Math.floor(Number(input.sellQty || 0))),
      ds_ratio: null,
      ds_bps: 0,
      sentiment_id: null,
      sentiment_category: null,
      sentiment_bps: 0,
      events: [] as Array<{ id: string; title: string; impact_level: string; adjustment_bps: number }>,
      event_bps: 0,
      total_bps: 0,
      raw_value: null,
      limit_bps: cfg.max_move_bps,
      final_value: null,
      limit_applied: 0,
      ltp_at_calc: ltp,
      price_diff: null,
      deviation_pct: null,
      deviation_label: 'Unavailable',
      config_version: cfg.version,
      alerts,
    };
  }

  // 1. Fundamental Return from approved CPI (never treat missing as zero)
  let fundamentalBps = 0;
  let incompleteCpi = false;
  if (cfg.enable_cpi) {
    const cur = toScaled100(input.currentCpi);
    const old = toScaled100(input.previousCpi);
    if (cur === null || old === null) {
      incompleteCpi = true;
      alerts.push({ severity: 'warning', code: 'MISSING_CPI', message: `Missing approved current or previous CPI for ${input.symbol}` });
    } else {
      const diffScaled = cur - old; // ×100
      fundamentalBps = Number(divRoundBigInt(diffScaled * BigInt(cfg.cpi_multiplier_bps), 100n));
      if (Math.abs(Number(diffScaled)) >= 1000) {
        alerts.push({ severity: 'warning', code: 'LARGE_CPI_CHANGE', message: `Large CPI change of ${(Number(diffScaled) / 100).toFixed(2)} points for ${input.symbol}` });
      }
    }
  }

  // 2. Demand & Supply from valid open order book quantities
  const ds = cfg.enable_demand_supply
    ? computeDemandSupply(input.buyQty, input.sellQty, cfg.ds_bands)
    : { buyQty: Math.max(0, Math.floor(Number(input.buyQty || 0))), sellQty: Math.max(0, Math.floor(Number(input.sellQty || 0))), ratio: null, bps: 0, alert: null };
  if (ds.alert) {
    alerts.push({ severity: 'warning', code: 'DS_IMBALANCE', message: ds.alert });
  }

  // 3. Approved Market Sentiment
  let sentimentId: string | null = null;
  let sentimentCategory: string | null = null;
  let sentimentBps = 0;
  if (cfg.enable_sentiment && input.sentiment) {
    if (input.sentiment.status === 'approved') {
      sentimentId = input.sentiment.id;
      sentimentCategory = input.sentiment.category;
      sentimentBps = Number(input.sentiment.adjustment_bps ?? cfg.sentiment_values[input.sentiment.category] ?? 0);
    } else {
      alerts.push({ severity: 'info', code: 'UNAPPROVED_SENTIMENT', message: `Sentiment record excluded (status: ${input.sentiment.status})` });
    }
  }

  // 4. Approved, non-expired, non-duplicate Corporate Events
  const seen = new Set<string>(input.appliedEventIds || []);
  const appliedEvents: Array<{ id: string; title: string; impact_level: string; adjustment_bps: number }> = [];
  let eventBps = 0;
  if (cfg.enable_events && Array.isArray(input.events)) {
    for (const ev of input.events) {
      if (ev.status !== 'approved') {
        alerts.push({ severity: 'info', code: 'UNAPPROVED_EVENT', message: `Event "${ev.title}" excluded (status: ${ev.status})` });
        continue;
      }
      if (ev.effective_date && ev.effective_date > input.today) continue;
      if (ev.expiry_date && ev.expiry_date < input.today) {
        alerts.push({ severity: 'info', code: 'EXPIRED_EVENT', message: `Event "${ev.title}" excluded (expired ${ev.expiry_date})` });
        continue;
      }
      if (seen.has(ev.id)) {
        alerts.push({ severity: 'info', code: 'DUPLICATE_EVENT', message: `Duplicate event "${ev.title}" skipped` });
        continue;
      }
      seen.add(ev.id);
      const bps = Number(ev.adjustment_bps ?? cfg.event_values[ev.impact_level] ?? 0);
      eventBps += bps;
      appliedEvents.push({ id: ev.id, title: ev.title, impact_level: ev.impact_level, adjustment_bps: bps });
    }
  }

  if (incompleteCpi) {
    return {
      symbol: input.symbol,
      period: input.period,
      status: 'incomplete' as const,
      reason: 'Missing approved current or previous CPI data',
      prev_fundamental: Number(prev),
      current_cpi: input.currentCpi ?? null,
      previous_cpi: input.previousCpi ?? null,
      cpi_rating: input.cpiRating || '',
      fundamental_bps: 0,
      buy_qty: ds.buyQty,
      sell_qty: ds.sellQty,
      ds_ratio: ds.ratio,
      ds_bps: ds.bps,
      sentiment_id: sentimentId,
      sentiment_category: sentimentCategory,
      sentiment_bps: sentimentBps,
      events: appliedEvents,
      event_bps: eventBps,
      total_bps: 0,
      raw_value: null,
      limit_bps: cfg.max_move_bps,
      final_value: null,
      limit_applied: 0,
      ltp_at_calc: ltp,
      price_diff: ltp - Number(prev),
      deviation_pct: Number(divRoundBigInt(BigInt(ltp - Number(prev)) * 1000000n, BigInt(Number(prev)))) / 10000,
      deviation_label: ltp > Number(prev) ? 'Above Fundamental Value' : ltp < Number(prev) ? 'Below Fundamental Value' : 'Equal to Fundamental Value',
      config_version: cfg.version,
      alerts,
    };
  }

  // Combined return & exact integer rounding
  const totalBps = fundamentalBps + ds.bps + sentimentBps + eventBps;
  const rawValue = Math.max(100, applyBps(Number(prev), totalBps));

  // Reference-price movement limit (separate from trading circuit limits)
  const maxAllowed = applyBps(Number(prev), cfg.max_move_bps);
  const minAllowed = Math.max(100, applyBps(Number(prev), -cfg.max_move_bps));
  let finalValue = rawValue;
  let limitApplied = 0;

  if (rawValue > maxAllowed) {
    finalValue = maxAllowed;
    limitApplied = 1;
    alerts.push({ severity: 'warning', code: 'LIMIT_HIT_UP', message: `Positive movement limit (±${(cfg.max_move_bps / 100).toFixed(2)}%) applied to ${input.symbol}: raw ₹${(rawValue / 100).toFixed(2)} → ₹${(finalValue / 100).toFixed(2)}` });
  } else if (rawValue < minAllowed) {
    finalValue = minAllowed;
    limitApplied = 1;
    alerts.push({ severity: 'warning', code: 'LIMIT_HIT_DOWN', message: `Negative movement limit (±${(cfg.max_move_bps / 100).toFixed(2)}%) applied to ${input.symbol}: raw ₹${(rawValue / 100).toFixed(2)} → ₹${(finalValue / 100).toFixed(2)}` });
  }

  if (!limitApplied && Math.abs(totalBps) >= 500) {
    alerts.push({ severity: 'info', code: 'LARGE_FV_CHANGE', message: `Large fundamental move of ${totalBps >= 0 ? '+' : ''}${(totalBps / 100).toFixed(2)}% for ${input.symbol}` });
  }

  // Deviation between LTP (read-only) and calculated Fundamental Value
  const priceDiff = ltp - finalValue;
  const deviationPct = finalValue > 0
    ? Number(divRoundBigInt(BigInt(priceDiff) * 1000000n, BigInt(finalValue))) / 10000
    : 0;
  const deviationLabel = priceDiff > 0 ? 'Above Fundamental Value' : priceDiff < 0 ? 'Below Fundamental Value' : 'Equal to Fundamental Value';

  if (Math.abs(deviationPct) >= 10) {
    alerts.push({ severity: 'warning', code: 'LARGE_DEVIATION', message: `LTP deviates from Fundamental Value by ${deviationPct >= 0 ? '+' : ''}${deviationPct.toFixed(2)}% for ${input.symbol}` });
  }

  return {
    symbol: input.symbol,
    period: input.period,
    status: 'calculated' as const,
    reason: limitApplied ? 'Movement limit applied' : 'Calculated from approved inputs',
    prev_fundamental: Number(prev),
    current_cpi: input.currentCpi ?? null,
    previous_cpi: input.previousCpi ?? null,
    cpi_rating: input.cpiRating || '',
    fundamental_bps: fundamentalBps,
    buy_qty: ds.buyQty,
    sell_qty: ds.sellQty,
    ds_ratio: ds.ratio,
    ds_bps: ds.bps,
    sentiment_id: sentimentId,
    sentiment_category: sentimentCategory,
    sentiment_bps: sentimentBps,
    events: appliedEvents,
    event_bps: eventBps,
    total_bps: totalBps,
    raw_value: rawValue,
    limit_bps: cfg.max_move_bps,
    final_value: finalValue,
    limit_applied: limitApplied,
    ltp_at_calc: ltp,
    price_diff: priceDiff,
    deviation_pct: deviationPct,
    deviation_label: deviationLabel,
    config_version: cfg.version,
    alerts,
  };
}
