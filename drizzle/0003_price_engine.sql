-- CCX / CSM — Price Engine Schema (Additive Migration)
-- Strictly separate from shares.price (LTP) and trade settlement.
-- All currency values stored as BIGINT paise (100 = ₹1.00).
-- All percentages stored as INTEGER basis points (100 = 1.00%).

BEGIN;

CREATE TABLE IF NOT EXISTS pe_config (
  id BIGSERIAL PRIMARY KEY,
  version INTEGER NOT NULL UNIQUE,
  cpi_multiplier_bps INTEGER NOT NULL DEFAULT 50 CHECK (cpi_multiplier_bps >= 0 AND cpi_multiplier_bps <= 1000),
  max_move_bps INTEGER NOT NULL DEFAULT 1000 CHECK (max_move_bps >= 50 AND max_move_bps <= 10000),
  enable_cpi SMALLINT NOT NULL DEFAULT 1 CHECK (enable_cpi IN (0, 1)),
  enable_demand_supply SMALLINT NOT NULL DEFAULT 1 CHECK (enable_demand_supply IN (0, 1)),
  enable_sentiment SMALLINT NOT NULL DEFAULT 1 CHECK (enable_sentiment IN (0, 1)),
  enable_events SMALLINT NOT NULL DEFAULT 1 CHECK (enable_events IN (0, 1)),
  schedule_mode TEXT NOT NULL DEFAULT 'weekly_friday' CHECK (schedule_mode IN ('manual', 'daily', 'weekly_friday')),
  publish_time TEXT NOT NULL DEFAULT '16:00',
  ds_bands_json TEXT NOT NULL,
  sentiment_values_json TEXT NOT NULL,
  event_values_json TEXT NOT NULL,
  active SMALLINT NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pe_cpi_records (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES shares(symbol) ON DELETE CASCADE,
  cpi_value NUMERIC(8, 2) NOT NULL CHECK (cpi_value >= 0 AND cpi_value <= 1000),
  rating TEXT NOT NULL DEFAULT '',
  period TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  entered_by TEXT NOT NULL,
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS pe_cpi_symbol_status ON pe_cpi_records(symbol, status, effective_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS pe_sentiment_records (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES shares(symbol) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('Extremely Positive', 'Positive', 'Neutral', 'Negative', 'Extremely Negative')),
  adjustment_bps INTEGER NOT NULL,
  reason TEXT NOT NULL,
  effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
  period TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  entered_by TEXT NOT NULL,
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS pe_sentiment_symbol_period ON pe_sentiment_records(symbol, period, status);

CREATE TABLE IF NOT EXISTS pe_events (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES shares(symbol) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Corporate',
  impact_level TEXT NOT NULL CHECK (impact_level IN ('Major Positive', 'Moderate Positive', 'Minor Positive', 'No Impact', 'Minor Negative', 'Moderate Negative', 'Major Negative')),
  adjustment_bps INTEGER NOT NULL,
  evidence TEXT NOT NULL DEFAULT '',
  effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expiry_date DATE,
  period TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  overlap_warning SMALLINT NOT NULL DEFAULT 0 CHECK (overlap_warning IN (0, 1)),
  entered_by TEXT NOT NULL,
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS pe_events_symbol_status ON pe_events(symbol, status, effective_date DESC);

CREATE TABLE IF NOT EXISTS pe_calculations (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES shares(symbol) ON DELETE CASCADE,
  period TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  prev_fundamental BIGINT,
  current_cpi NUMERIC(8, 2),
  previous_cpi NUMERIC(8, 2),
  cpi_rating TEXT NOT NULL DEFAULT '',
  fundamental_bps INTEGER NOT NULL DEFAULT 0,
  buy_qty INTEGER NOT NULL DEFAULT 0,
  sell_qty INTEGER NOT NULL DEFAULT 0,
  ds_ratio NUMERIC(12, 4),
  ds_bps INTEGER NOT NULL DEFAULT 0,
  sentiment_id TEXT,
  sentiment_category TEXT,
  sentiment_bps INTEGER NOT NULL DEFAULT 0,
  events_json TEXT NOT NULL DEFAULT '[]',
  event_bps INTEGER NOT NULL DEFAULT 0,
  total_bps INTEGER NOT NULL DEFAULT 0,
  raw_value BIGINT,
  limit_bps INTEGER NOT NULL DEFAULT 1000,
  final_value BIGINT,
  published_value BIGINT,
  limit_applied SMALLINT NOT NULL DEFAULT 0 CHECK (limit_applied IN (0, 1)),
  ltp_at_calc BIGINT NOT NULL,
  price_diff BIGINT,
  deviation_pct NUMERIC(10, 4),
  status TEXT NOT NULL CHECK (status IN ('pending', 'calculating', 'calculated', 'published', 'incomplete', 'failed', 'requires_review')),
  reason TEXT NOT NULL DEFAULT '',
  config_version INTEGER NOT NULL,
  alerts_json TEXT NOT NULL DEFAULT '[]',
  actor TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  published_by TEXT
);

CREATE INDEX IF NOT EXISTS pe_calc_symbol_date ON pe_calculations(symbol, created_at DESC);
CREATE INDEX IF NOT EXISTS pe_calc_symbol_period ON pe_calculations(symbol, period, status);

CREATE TABLE IF NOT EXISTS pe_alerts (
  id TEXT PRIMARY KEY,
  symbol TEXT,
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'error')),
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  calc_id TEXT,
  acknowledged SMALLINT NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)),
  acknowledged_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS pe_alerts_open ON pe_alerts(acknowledged, created_at DESC);

-- Seed default v1 configuration if not present
INSERT INTO pe_config (
  version, cpi_multiplier_bps, max_move_bps,
  enable_cpi, enable_demand_supply, enable_sentiment, enable_events,
  schedule_mode, publish_time,
  ds_bands_json, sentiment_values_json, event_values_json,
  active, updated_by, created_at
)
SELECT
  1, 50, 1000,
  1, 1, 1, 1,
  'weekly_friday', '16:00',
  '[{"min":2.0,"inclusive":false,"bps":200,"label":"Above 2.00"},{"min":1.5,"inclusive":true,"bps":150,"label":"1.50 to 2.00"},{"min":1.1,"inclusive":true,"bps":50,"label":"1.10 to below 1.50"},{"min":0.9,"inclusive":true,"bps":0,"label":"0.90 to below 1.10"},{"min":0.67,"inclusive":true,"bps":-50,"label":"0.67 to below 0.90"},{"min":0.5,"inclusive":true,"bps":-150,"label":"0.50 to below 0.67"},{"min":null,"inclusive":false,"bps":-200,"label":"Below 0.50"}]',
  '{"Extremely Positive":100,"Positive":50,"Neutral":0,"Negative":-50,"Extremely Negative":-100}',
  '{"Major Positive":200,"Moderate Positive":100,"Minor Positive":50,"No Impact":0,"Minor Negative":-50,"Moderate Negative":-100,"Major Negative":-200}',
  1, 'SYSTEM', NOW()
WHERE NOT EXISTS (SELECT 1 FROM pe_config WHERE version = 1);

COMMIT;
