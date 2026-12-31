// @ts-nocheck
export const FORMULA_VERSION = 'v1';

export const CPI_WEIGHTS = {
  morning_bliss: 0.15,
  academic: 0.25,
  overall: 0.20,
  attendance: 0.15,
  competitions: 0.10,
  discipline: 0.10,
  achievements: 0.05,
};

export const CPI_LABELS = {
  morning_bliss: 'Morning Bliss Score',
  academic: 'Academic Performance',
  overall: 'Overall Class Performance',
  attendance: 'Attendance',
  competitions: 'Competitions',
  discipline: 'Discipline',
  achievements: 'Special Achievements',
};

export const EVENT_CATEGORIES = {
  major_positive: { label: 'Major positive', pct: 2.0 },
  moderate_positive: { label: 'Moderate positive', pct: 1.0 },
  minor_positive: { label: 'Minor positive', pct: 0.5 },
  none: { label: 'No corporate event', pct: 0.0 },
  minor_negative: { label: 'Minor negative', pct: -0.5 },
  moderate_negative: { label: 'Moderate negative', pct: -1.0 },
  major_negative: { label: 'Major negative', pct: -2.0 },
};

export const SENTIMENT_LEVELS = [
  { score: 2, label: 'Extremely Positive', pct: 1.0 },
  { score: 1, label: 'Positive', pct: 0.5 },
  { score: 0, label: 'Neutral', pct: 0.0 },
  { score: -1, label: 'Negative', pct: -0.5 },
  { score: -2, label: 'Extremely Negative', pct: -1.0 },
];

export function ratingForCpi(cpi: number): string {
  if (cpi >= 95) return 'AAA+';
  if (cpi >= 90) return 'AAA';
  if (cpi >= 85) return 'AA';
  if (cpi >= 80) return 'A+';
  if (cpi >= 75) return 'A';
  if (cpi >= 70) return 'BBB';
  if (cpi >= 60) return 'BB';
  if (cpi >= 50) return 'B';
  if (cpi >= 40) return 'C';
  return 'Watchlist';
}

export function ratingDescription(rating: string): string {
  return ({
    'AAA+': 'Exceptional',
    'AAA': 'Excellent',
    'AA': 'Very strong',
    'A+': 'Strong',
    'A': 'Good',
    'BBB': 'Above average',
    'BB': 'Average',
    'B': 'Below average',
    'C': 'Weak',
    'Watchlist': 'Critical attention',
  })[rating] || 'Unrated';
}

export function computeCpi(scores: Record<string, any>) {
  const clean: Record<string, number> = {};
  let total = 0;
  for (const [key, weight] of Object.entries(CPI_WEIGHTS)) {
    const raw = scores?.[key];
    if (raw === '' || raw === null || raw === undefined) {
      throw Object.assign(new Error(`Missing score for ${CPI_LABELS[key]} (missing data cannot default to 0)`), { status: 400 });
    }
    const num = Number(raw);
    const minScore = key === 'discipline' ? -100 : 0;
    if (!Number.isFinite(num) || num < minScore || num > 100) {
      throw Object.assign(new Error(`${CPI_LABELS[key]} must be between ${minScore} and 100`), { status: 400 });
    }
    clean[key] = Math.round(num * 100) / 100;
    total += clean[key] * weight;
  }
  const cpi = Math.max(0, Math.round(total * 100) / 100);
  return { scores: clean, cpi, rating: ratingForCpi(cpi) };
}

export function dsrAdjustment(buyQty: number, sellQty: number) {
  const b = Math.max(0, Number(buyQty || 0));
  const s = Math.max(0, Number(sellQty || 0));
  if (b === 0 && s === 0) return { ratio: null, pct: 0, label: 'No open orders' };
  if (s === 0 && b > 0) return { ratio: null, pct: 2.0, label: 'No supply (buying only)' };
  if (b === 0 && s > 0) return { ratio: 0, pct: -2.0, label: 'No demand (selling only)' };
  const ratio = Math.round((b / s) * 1000) / 1000;
  if (ratio > 2.0) return { ratio, pct: 2.0, label: 'Very strong buying' };
  if (ratio >= 1.5) return { ratio, pct: 1.5, label: 'Strong buying' };
  if (ratio >= 1.1) return { ratio, pct: 0.5, label: 'Moderate buying' };
  if (ratio >= 0.9) return { ratio, pct: 0.0, label: 'Balanced' };
  if (ratio >= 0.67) return { ratio, pct: -0.5, label: 'Moderate selling' };
  if (ratio >= 0.5) return { ratio, pct: -1.5, label: 'Strong selling' };
  return { ratio, pct: -2.0, label: 'Very strong selling' };
}

export function sentimentAdjustment(score: number) {
  const s = Number(score ?? 0);
  if (!Number.isInteger(s) || s < -2 || s > 2) {
    throw Object.assign(new Error('Sentiment score must be an integer between -2 and +2'), { status: 400 });
  }
  return s * 0.5;
}

export function eventAdjustment(category: string) {
  const key = category || 'none';
  const entry = EVENT_CATEGORIES[key];
  if (!entry) throw Object.assign(new Error('Invalid corporate event category'), { status: 400 });
  return { key, pct: entry.pct, label: entry.label };
}

export function circuitBand(prevClose: number, pctLimit = 10) {
  const base = Number(prevClose || 0);
  return {
    low: Math.max(100, Math.round(base * (1 - pctLimit / 100))),
    high: Math.round(base * (1 + pctLimit / 100)),
  };
}

export function computeValuation({
  share,
  scores,
  buyQty = 0,
  sellQty = 0,
  dsOverride = null,
  sentimentScore = 0,
  eventCategory = 'none',
  skipCpiChange = false,
  pctLimit = 10,
}: any) {
  const prevFv = Number(share.reference_price || share.price);
  const prevCpi = share.cpi !== null && share.cpi !== undefined ? Number(share.cpi) : null;
  let cpiData: any;
  let frPct = 0;

  if (skipCpiChange && prevCpi !== null) {
    cpiData = { scores: null, cpi: prevCpi, rating: share.rating || ratingForCpi(prevCpi) };
    frPct = 0;
  } else {
    cpiData = computeCpi(scores);
    frPct = prevCpi !== null ? Math.round((cpiData.cpi - prevCpi) * 0.5 * 1000) / 1000 : 0;
  }

  let ds = dsrAdjustment(buyQty, sellQty);
  if (dsOverride !== null && dsOverride !== '' && dsOverride !== undefined) {
    const ov = Number(dsOverride);
    if (!Number.isFinite(ov) || ov < -10 || ov > 10) {
      throw Object.assign(new Error('Manual DS adjustment must be between -10% and +10%'), { status: 400 });
    }
    ds = { ratio: ds.ratio, pct: Math.round(ov * 1000) / 1000, label: 'Manual override' };
  }
  const msPct = sentimentAdjustment(sentimentScore);
  const ce = eventAdjustment(eventCategory);
  const totalReturnPct = Math.round((frPct + ds.pct + msPct + ce.pct) * 1000) / 1000;
  const newFv = Math.max(100, Math.round(prevFv * (1 + totalReturnPct / 100)));
  const band = circuitBand(share.previous || prevFv, pctLimit);

  return {
    symbol: share.symbol,
    name: share.name,
    prev_cpi: prevCpi,
    new_cpi: cpiData.cpi,
    rating: cpiData.rating,
    rating_label: ratingDescription(cpiData.rating),
    scores: cpiData.scores,
    weights: CPI_WEIGHTS,
    fr_pct: frPct,
    ds_ratio: ds.ratio,
    ds_pct: ds.pct,
    ds_label: ds.label,
    buy_qty: Number(buyQty || 0),
    sell_qty: Number(sellQty || 0),
    sentiment_score: Number(sentimentScore || 0),
    ms_pct: msPct,
    event_category: ce.key,
    event_label: ce.label,
    ce_pct: ce.pct,
    total_return_pct: totalReturnPct,
    prev_fv: prevFv,
    new_fv: newFv,
    circuit_low: band.low,
    circuit_high: band.high,
    formula_version: FORMULA_VERSION,
  };
}
