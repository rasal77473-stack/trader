-- CCX (Caliph Campus Exchange) — Fresh Production PostgreSQL Schema
-- Zero demo/mock accounts, zero trial trades, zero sample signals.
-- Admin account: ADMIN786 (password configured via PBKDF2-SHA256 hash).

BEGIN;

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  alias TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'broker', 'student')),
  clearing_access SMALLINT NOT NULL DEFAULT 0 CHECK (clearing_access IN (0, 1) AND (clearing_access = 0 OR role = 'broker')),
  class SMALLINT CHECK (class BETWEEN 1 AND 12),
  password TEXT NOT NULL,
  active SMALLINT NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  mock SMALLINT NOT NULL DEFAULT 0 CHECK (mock IN (0, 1)),
  balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  initial_credit BIGINT NOT NULL DEFAULT 0 CHECK (initial_credit >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS config (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  market TEXT NOT NULL DEFAULT 'closed' CHECK (market IN ('open', 'paused', 'closed')),
  initial_credit BIGINT NOT NULL DEFAULT 1000000 CHECK (initial_credit >= 0),
  max_order INTEGER NOT NULL DEFAULT 500 CHECK (max_order BETWEEN 1 AND 10000),
  max_change INTEGER NOT NULL DEFAULT 10 CHECK (max_change BETWEEN 1 AND 100),
  trading_start TEXT NOT NULL DEFAULT '09:00',
  trading_end TEXT NOT NULL DEFAULT '15:00',
  scheduled SMALLINT NOT NULL DEFAULT 0 CHECK (scheduled IN (0, 1)),
  demo_login SMALLINT NOT NULL DEFAULT 0 CHECK (demo_login IN (0, 1)),
  initialized SMALLINT NOT NULL DEFAULT 1,
  launch_at TIMESTAMPTZ,
  launch_price BIGINT CHECK (launch_price IS NULL OR launch_price BETWEEN 100 AND 1000000000),
  launch_by TEXT REFERENCES accounts(id)
);

CREATE TABLE IF NOT EXISTS shares (
  symbol TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  class SMALLINT,
  price BIGINT NOT NULL CHECK (price > 0),
  previous BIGINT NOT NULL CHECK (previous > 0),
  opening BIGINT NOT NULL CHECK (opening > 0),
  high BIGINT NOT NULL CHECK (high > 0),
  low BIGINT NOT NULL CHECK (low > 0),
  active SMALLINT NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS holdings (
  student TEXT NOT NULL REFERENCES accounts(id),
  symbol TEXT NOT NULL REFERENCES shares(symbol),
  qty INTEGER NOT NULL CHECK (qty >= 0),
  cost BIGINT NOT NULL CHECK (cost >= 0),
  PRIMARY KEY (student, symbol)
);

CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  student TEXT NOT NULL REFERENCES accounts(id),
  broker TEXT NOT NULL REFERENCES accounts(id),
  symbol TEXT NOT NULL REFERENCES shares(symbol),
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  qty INTEGER NOT NULL CHECK (qty > 0),
  price BIGINT NOT NULL CHECK (price > 0),
  total BIGINT NOT NULL CHECK (total = qty * price),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  seed SMALLINT NOT NULL DEFAULT 0 CHECK (seed IN (0, 1))
);

CREATE TABLE IF NOT EXISTS clearing_orders (
  id TEXT PRIMARY KEY,
  student TEXT NOT NULL REFERENCES accounts(id),
  broker TEXT NOT NULL REFERENCES accounts(id),
  symbol TEXT NOT NULL REFERENCES shares(symbol),
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  qty INTEGER NOT NULL CHECK (qty > 0),
  price BIGINT NOT NULL CHECK (price > 0),
  total BIGINT NOT NULL CHECK (total = qty * price),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled', 'rejected')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  decided_by TEXT REFERENCES accounts(id),
  reason TEXT,
  CHECK (
    (status = 'pending' AND decided_at IS NULL AND decided_by IS NULL AND reason IS NULL) OR
    (status = 'settled' AND decided_at IS NOT NULL AND decided_by IS NOT NULL AND reason IS NULL) OR
    (status = 'rejected' AND decided_at IS NOT NULL AND decided_by IS NOT NULL AND LENGTH(TRIM(reason)) >= 3)
  )
);

CREATE TABLE IF NOT EXISTS price_history (
  id BIGSERIAL PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES shares(symbol),
  price BIGINT NOT NULL CHECK (price > 0),
  reason TEXT NOT NULL,
  actor TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived SMALLINT NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Event', 'Announcement', 'Price update', 'Policy')),
  symbol TEXT REFERENCES shares(symbol),
  impact TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  published SMALLINT NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived SMALLINT NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE TABLE IF NOT EXISTS credits (
  id TEXT PRIMARY KEY,
  student TEXT NOT NULL REFERENCES accounts(id),
  amount BIGINT NOT NULL,
  reason TEXT NOT NULL,
  actor TEXT NOT NULL REFERENCES accounts(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit (
  id BIGSERIAL PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  object TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES accounts(id),
  expires BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_ms BIGINT NOT NULL
);

-- Indexes
CREATE INDEX IF NOT EXISTS trades_student_date ON trades(student, created_at);
CREATE INDEX IF NOT EXISTS trades_broker_date ON trades(broker, created_at);
CREATE INDEX IF NOT EXISTS history_symbol_date ON price_history(symbol, created_at);
CREATE INDEX IF NOT EXISTS audit_date ON audit(created_at);
CREATE INDEX IF NOT EXISTS clearing_status_date ON clearing_orders(status, submitted_at);
CREATE INDEX IF NOT EXISTS clearing_student_status ON clearing_orders(student, status, symbol);
CREATE INDEX IF NOT EXISTS clearing_broker_date ON clearing_orders(broker, submitted_at);

-- Compatibility view (always empty in fresh production mode)
CREATE OR REPLACE VIEW ccx_trial_accounts AS
  SELECT id FROM accounts WHERE role <> 'admin' AND mock = 1;

-- Trigger functions
CREATE OR REPLACE FUNCTION ccx_clearing_submit_validate() RETURNS TRIGGER AS $$
DECLARE
  cfg RECORD;
  ist_hm TEXT;
  avail BIGINT;
  avail_qty INTEGER;
BEGIN
  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'Order must enter the clearing queue';
  END IF;
  IF EXISTS (SELECT 1 FROM trades WHERE id = NEW.id) THEN
    RAISE EXCEPTION 'Order reference already used';
  END IF;

  SELECT * INTO cfg FROM config WHERE id = 1;
  IF cfg.market <> 'open' THEN
    RAISE EXCEPTION 'Market is not open';
  END IF;
  IF cfg.scheduled = 1 THEN
    ist_hm := TO_CHAR(NOW() AT TIME ZONE 'Asia/Kolkata', 'HH24:MI');
    IF ist_hm < cfg.trading_start OR ist_hm >= cfg.trading_end THEN
      RAISE EXCEPTION 'Outside trading hours';
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.broker AND role = 'broker' AND clearing_access = 0 AND active = 1) THEN
    RAISE EXCEPTION 'Broker inactive';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.student AND role = 'student' AND active = 1) THEN
    RAISE EXCEPTION 'Student inactive';
  END IF;
  IF NEW.qty > cfg.max_order THEN
    RAISE EXCEPTION 'Order limit exceeded';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM shares WHERE symbol = NEW.symbol AND price = NEW.price AND active = 1) THEN
    RAISE EXCEPTION 'Price changed or share suspended';
  END IF;

  IF NEW.side = 'buy' THEN
    SELECT a.balance - COALESCE((SELECT SUM(o.total) FROM clearing_orders o WHERE o.student = NEW.student AND o.status = 'pending' AND o.side = 'buy'), 0)
      INTO avail
      FROM accounts a WHERE a.id = NEW.student;
    IF avail < NEW.total THEN
      RAISE EXCEPTION 'Insufficient available credits (pending orders reserve credits)';
    END IF;
  ELSE
    SELECT COALESCE((SELECT h.qty FROM holdings h WHERE h.student = NEW.student AND h.symbol = NEW.symbol), 0)
         - COALESCE((SELECT SUM(o.qty) FROM clearing_orders o WHERE o.student = NEW.student AND o.symbol = NEW.symbol AND o.status = 'pending' AND o.side = 'sell'), 0)
      INTO avail_qty;
    IF avail_qty < NEW.qty THEN
      RAISE EXCEPTION 'Insufficient available shares (pending orders reserve shares)';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS clearing_submit_validate ON clearing_orders;
CREATE TRIGGER clearing_submit_validate
  BEFORE INSERT ON clearing_orders
  FOR EACH ROW EXECUTE FUNCTION ccx_clearing_submit_validate();

CREATE OR REPLACE FUNCTION ccx_clearing_submit_audit() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO audit(actor, action, object, details, created_at)
  VALUES (NEW.broker, 'Order submitted for clearing', NEW.id, NEW.side || ' ' || NEW.qty || ' ' || NEW.symbol || ' at ' || NEW.price, NEW.submitted_at);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS clearing_submit_audit ON clearing_orders;
CREATE TRIGGER clearing_submit_audit
  AFTER INSERT ON clearing_orders
  FOR EACH ROW EXECUTE FUNCTION ccx_clearing_submit_audit();

CREATE OR REPLACE FUNCTION ccx_clearing_transition_validate() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status <> 'pending' OR NEW.status NOT IN ('settled', 'rejected') THEN
    RAISE EXCEPTION 'Order has already been decided';
  END IF;
  IF NEW.id <> OLD.id OR NEW.student <> OLD.student OR NEW.broker <> OLD.broker
     OR NEW.symbol <> OLD.symbol OR NEW.side <> OLD.side OR NEW.qty <> OLD.qty
     OR NEW.price <> OLD.price OR NEW.total <> OLD.total OR NEW.submitted_at <> OLD.submitted_at THEN
    RAISE EXCEPTION 'Order details cannot be changed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM accounts
    WHERE id = NEW.decided_by AND active = 1
      AND (role = 'admin' OR (role = 'broker' AND clearing_access = 1))
  ) OR NEW.decided_by = NEW.broker THEN
    RAISE EXCEPTION 'Clearing approval permission required';
  END IF;
  IF NEW.status = 'rejected' AND (NEW.reason IS NULL OR LENGTH(TRIM(NEW.reason)) < 3 OR LENGTH(NEW.reason) > 240) THEN
    RAISE EXCEPTION 'Rejection reason required';
  END IF;
  IF NEW.status = 'settled' THEN
    IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.student AND role = 'student' AND active = 1) THEN
      RAISE EXCEPTION 'Student inactive';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.broker AND role = 'broker' AND clearing_access = 0 AND active = 1) THEN
      RAISE EXCEPTION 'Broker inactive';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM shares WHERE symbol = NEW.symbol AND active = 1) THEN
      RAISE EXCEPTION 'Share suspended';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS clearing_transition_validate ON clearing_orders;
CREATE TRIGGER clearing_transition_validate
  BEFORE UPDATE ON clearing_orders
  FOR EACH ROW EXECUTE FUNCTION ccx_clearing_transition_validate();

CREATE OR REPLACE FUNCTION ccx_trade_validate() RETURNS TRIGGER AS $$
DECLARE
  avail BIGINT;
  avail_qty INTEGER;
BEGIN
  IF NEW.seed = 0 THEN
    IF NOT EXISTS (
      SELECT 1 FROM clearing_orders o JOIN accounts a ON a.id = o.decided_by
      WHERE o.id = NEW.id AND o.status = 'settled'
        AND o.student = NEW.student AND o.broker = NEW.broker
        AND o.symbol = NEW.symbol AND o.side = NEW.side
        AND o.qty = NEW.qty AND o.price = NEW.price
        AND o.total = NEW.total AND o.decided_at = NEW.created_at
        AND a.active = 1 AND (a.role = 'admin' OR (a.role = 'broker' AND a.clearing_access = 1))
        AND o.decided_by <> o.broker
    ) THEN
      RAISE EXCEPTION 'Clearing approval required';
    END IF;
    IF NEW.side = 'buy' THEN
      SELECT a.balance - COALESCE((SELECT SUM(o.total) FROM clearing_orders o WHERE o.student = NEW.student AND o.status = 'pending' AND o.side = 'buy'), 0)
        INTO avail FROM accounts a WHERE a.id = NEW.student;
      IF avail < NEW.total THEN
        RAISE EXCEPTION 'Insufficient available credits';
      END IF;
    ELSE
      SELECT COALESCE((SELECT h.qty FROM holdings h WHERE h.student = NEW.student AND h.symbol = NEW.symbol), 0)
           - COALESCE((SELECT SUM(o.qty) FROM clearing_orders o WHERE o.student = NEW.student AND o.symbol = NEW.symbol AND o.status = 'pending' AND o.side = 'sell'), 0)
        INTO avail_qty;
      IF avail_qty < NEW.qty THEN
        RAISE EXCEPTION 'Insufficient available shares';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trade_validate ON trades;
CREATE TRIGGER trade_validate
  BEFORE INSERT ON trades
  FOR EACH ROW EXECUTE FUNCTION ccx_trade_validate();

CREATE OR REPLACE FUNCTION ccx_trade_apply() RETURNS TRIGGER AS $$
BEGIN
  UPDATE accounts
    SET balance = balance + CASE WHEN NEW.side = 'sell' THEN NEW.total ELSE -NEW.total END,
        updated_at = NEW.created_at
    WHERE id = NEW.student;

  IF NEW.side = 'buy' THEN
    INSERT INTO holdings(student, symbol, qty, cost)
    VALUES (NEW.student, NEW.symbol, NEW.qty, NEW.total)
    ON CONFLICT (student, symbol)
    DO UPDATE SET qty = holdings.qty + NEW.qty, cost = holdings.cost + NEW.total;
  ELSE
    UPDATE holdings
      SET cost = CASE WHEN qty = NEW.qty THEN 0 ELSE ROUND(cost * (qty - NEW.qty)::NUMERIC / qty)::BIGINT END,
          qty = qty - NEW.qty
      WHERE student = NEW.student AND symbol = NEW.symbol;
  END IF;

  INSERT INTO audit(actor, action, object, details, created_at)
  VALUES (NEW.broker, 'Order executed', NEW.id, NEW.side || ' ' || NEW.qty || ' ' || NEW.symbol, NEW.created_at);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trade_apply ON trades;
CREATE TRIGGER trade_apply
  AFTER INSERT ON trades
  FOR EACH ROW EXECUTE FUNCTION ccx_trade_apply();

CREATE OR REPLACE FUNCTION ccx_clearing_settle() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO trades(id, student, broker, symbol, side, qty, price, total, created_at)
  VALUES (NEW.id, NEW.student, NEW.broker, NEW.symbol, NEW.side, NEW.qty, NEW.price, NEW.total, NEW.decided_at);
  INSERT INTO audit(actor, action, object, details, created_at)
  VALUES (NEW.decided_by, 'Clearing settlement approved', NEW.id, NEW.side || ' ' || NEW.qty || ' ' || NEW.symbol || ' | locked quote ' || NEW.price, NEW.decided_at);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS clearing_settle ON clearing_orders;
CREATE TRIGGER clearing_settle
  AFTER UPDATE OF status ON clearing_orders
  FOR EACH ROW WHEN (NEW.status = 'settled')
  EXECUTE FUNCTION ccx_clearing_settle();

CREATE OR REPLACE FUNCTION ccx_clearing_reject() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO audit(actor, action, object, details, created_at)
  VALUES (NEW.decided_by, 'Clearing order rejected', NEW.id, NEW.reason, NEW.decided_at);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS clearing_reject ON clearing_orders;
CREATE TRIGGER clearing_reject
  AFTER UPDATE OF status ON clearing_orders
  FOR EACH ROW WHEN (NEW.status = 'rejected')
  EXECUTE FUNCTION ccx_clearing_reject();

CREATE OR REPLACE FUNCTION ccx_clearing_credit_reserve() RETURNS TRIGGER AS $$
DECLARE
  avail BIGINT;
BEGIN
  IF NEW.amount < 0 THEN
    SELECT a.balance + NEW.amount - COALESCE((SELECT SUM(o.total) FROM clearing_orders o WHERE o.student = NEW.student AND o.side = 'buy' AND o.status = 'pending'), 0)
      INTO avail FROM accounts a WHERE a.id = NEW.student;
    IF avail < 0 THEN
      RAISE EXCEPTION 'Credits are reserved for pending orders';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS clearing_credit_reserve ON credits;
CREATE TRIGGER clearing_credit_reserve
  BEFORE INSERT ON credits
  FOR EACH ROW EXECUTE FUNCTION ccx_clearing_credit_reserve();

CREATE OR REPLACE FUNCTION ccx_credits_apply() RETURNS TRIGGER AS $$
BEGIN
  UPDATE accounts SET balance = balance + NEW.amount, updated_at = NEW.created_at
  WHERE id = NEW.student AND role = 'student';
  INSERT INTO audit(actor, action, object, details, created_at)
  VALUES (NEW.actor, 'Credit adjustment', NEW.student, NEW.reason, NEW.created_at);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS credits_apply ON credits;
CREATE TRIGGER credits_apply
  AFTER INSERT ON credits
  FOR EACH ROW EXECUTE FUNCTION ccx_credits_apply();

-- Seed ONLY the production admin account and the 12 class shares (zero demo data)
INSERT INTO accounts(id, name, role, clearing_access, password, active, mock, balance, initial_credit, created_at, updated_at)
VALUES ('ADMIN786', 'Administrator', 'admin', 0, 'f7b0bf057dbb391fd9604800d5739d13:bc4967b808fc539d0de9766b55e04b6c5d3efe08498090cf5d1ce4a9a3060406', 1, 0, 0, 0, NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO config(id, market, initial_credit, max_order, max_change, trading_start, trading_end, scheduled, demo_login, initialized, launch_at, launch_price, launch_by)
VALUES (1, 'closed', 1000000, 500, 10, '09:00', '15:00', 0, 0, 1, NOW(), 10000, 'ADMIN786')
ON CONFLICT (id) DO NOTHING;

INSERT INTO shares(symbol, name, class, price, previous, opening, high, low, active, updated_at)
SELECT
  'CLS' || LPAD(i::TEXT, 2, '0'),
  'Class ' || i::TEXT,
  i,
  10000, 10000, 10000, 10000, 10000, 1, NOW()
FROM generate_series(1, 12) AS i
ON CONFLICT (symbol) DO NOTHING;

INSERT INTO price_history(symbol, price, reason, actor, created_at, archived)
SELECT 'CLS' || LPAD(i::TEXT, 2, '0'), 10000, 'Initial listing', 'ADMIN786', NOW(), 0
FROM generate_series(1, 12) AS i
WHERE NOT EXISTS (SELECT 1 FROM price_history WHERE symbol = 'CLS' || LPAD(i::TEXT, 2, '0'));

INSERT INTO audit(actor, action, object, details, created_at)
SELECT 'SYSTEM', 'Exchange initialized', 'CCX', 'Fresh production PostgreSQL database', NOW()
WHERE NOT EXISTS (SELECT 1 FROM audit WHERE actor = 'SYSTEM' AND action = 'Exchange initialized');

COMMIT;
