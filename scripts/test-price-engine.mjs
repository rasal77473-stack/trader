import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateFundamentalValue, computeDemandSupply, applyBps } from '../worker/price-engine.ts';

const base = {
  symbol: 'CLS12',
  period: '2026-12',
  today: '2026-12-31',
  prevFundamental: 10000, // ₹100.00
  ltp: 10000,
  currentCpi: 86,
  previousCpi: 80,
  buyQty: 0,
  sellQty: 0,
  sentiment: null,
  events: [],
};

test('1. CPI increases 80 -> 86 gives +3.00% (300 bps)', () => {
  const r = calculateFundamentalValue(base);
  assert.equal(r.status, 'calculated');
  assert.equal(r.fundamental_bps, 300);
  assert.equal(r.final_value, 10300);
});

test('2. CPI decreases 86 -> 80 gives -3.00% (-300 bps)', () => {
  const r = calculateFundamentalValue({ ...base, currentCpi: 80, previousCpi: 86 });
  assert.equal(r.fundamental_bps, -300);
  assert.equal(r.final_value, 9700);
});

test('3. CPI unchanged gives 0.00%', () => {
  const r = calculateFundamentalValue({ ...base, currentCpi: 80, previousCpi: 80 });
  assert.equal(r.fundamental_bps, 0);
  assert.equal(r.final_value, 10000);
});

test('4. Missing CPI marks calculation incomplete', () => {
  const r = calculateFundamentalValue({ ...base, currentCpi: null });
  assert.equal(r.status, 'incomplete');
  assert.equal(r.final_value, null);
});

test('5. Missing previous Fundamental Value marks incomplete', () => {
  const r = calculateFundamentalValue({ ...base, prevFundamental: null });
  assert.equal(r.status, 'incomplete');
  assert.equal(r.final_value, null);
});

test('6–11. Demand/Supply bands and edge cases', () => {
  assert.equal(computeDemandSupply(0, 0).bps, 0);
  assert.equal(computeDemandSupply(0, 0).ratio, null);
  assert.equal(computeDemandSupply(50, 0).bps, 200);
  assert.equal(computeDemandSupply(0, 50).bps, -200);
  assert.equal(computeDemandSupply(250, 100).bps, 200); // > 2.00
  assert.equal(computeDemandSupply(150, 100).bps, 150); // 1.50 to 2.00
  assert.equal(computeDemandSupply(120, 100).bps, 50);  // 1.10 to <1.50
  assert.equal(computeDemandSupply(100, 100).bps, 0);   // 0.90 to <1.10
  assert.equal(computeDemandSupply(80, 100).bps, -50);  // 0.67 to <0.90
  assert.equal(computeDemandSupply(60, 100).bps, -150); // 0.50 to <0.67
  assert.equal(computeDemandSupply(40, 100).bps, -200); // < 0.50
});

test('12–13. Sentiment: approved included, unapproved excluded', () => {
  const ok = calculateFundamentalValue({
    ...base,
    currentCpi: 80,
    sentiment: { id: 's1', category: 'Positive', adjustment_bps: 50, status: 'approved', effective_date: '2026-12-01' },
  });
  assert.equal(ok.sentiment_bps, 50);
  const bad = calculateFundamentalValue({
    ...base,
    currentCpi: 80,
    sentiment: { id: 's2', category: 'Positive', adjustment_bps: 50, status: 'pending', effective_date: '2026-12-01' },
  });
  assert.equal(bad.sentiment_bps, 0);
});

test('14–15. Corporate events: expired and duplicate skipped', () => {
  const r = calculateFundamentalValue({
    ...base,
    currentCpi: 80,
    events: [
      { id: 'e1', title: 'Expired', impact_level: 'Major Positive', adjustment_bps: 200, status: 'approved', effective_date: '2026-10-01', expiry_date: '2026-11-01' },
      { id: 'e2', title: 'Duplicate', impact_level: 'Moderate Positive', adjustment_bps: 100, status: 'approved', effective_date: '2026-12-01' },
      { id: 'e3', title: 'Valid', impact_level: 'Minor Positive', adjustment_bps: 50, status: 'approved', effective_date: '2026-12-01' },
    ],
    appliedEventIds: ['e2'],
  });
  assert.equal(r.event_bps, 50);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].id, 'e3');
});

test('16. Combined example: ₹100 +3% +1.5% +0.5% +1% = ₹106.00', () => {
  const r = calculateFundamentalValue({
    ...base,
    buyQty: 180,
    sellQty: 100, // ratio 1.80 -> +1.50%
    sentiment: { id: 's1', category: 'Positive', adjustment_bps: 50, status: 'approved', effective_date: '2026-12-01' },
    events: [{ id: 'e1', title: 'Major award', impact_level: 'Moderate Positive', adjustment_bps: 100, status: 'approved', effective_date: '2026-12-01' }],
  });
  assert.equal(r.total_bps, 600);
  assert.equal(r.raw_value, 10600);
  assert.equal(r.final_value, 10600);
  assert.equal(r.limit_applied, 0);
});

test('17–18. Positive and negative ±10% movement limits clamp correctly', () => {
  const up = calculateFundamentalValue({ ...base, currentCpi: 110, previousCpi: 80 }); // +15%
  assert.equal(up.raw_value, 11500);
  assert.equal(up.final_value, 11000);
  assert.equal(up.limit_applied, 1);

  const down = calculateFundamentalValue({ ...base, currentCpi: 50, previousCpi: 80 }); // -15%
  assert.equal(down.raw_value, 8500);
  assert.equal(down.final_value, 9000);
  assert.equal(down.limit_applied, 1);
});

test('19. LTP remains untouched and deviation computed accurately', () => {
  const r = calculateFundamentalValue({ ...base, ltp: 11200, currentCpi: 86, previousCpi: 80 });
  assert.equal(r.ltp_at_calc, 11200);
  assert.equal(r.final_value, 10300);
  assert.equal(r.price_diff, 900);
  assert.equal(r.deviation_label, 'Above Fundamental Value');
});

test('20. Exact decimal/bps rounding avoids float drift', () => {
  assert.equal(applyBps(10001, 50), 10051);
  assert.equal(applyBps(10000, 100), 10100);
});
