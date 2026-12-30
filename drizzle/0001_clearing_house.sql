-- Additive migration: preserve existing accounts, positions, historical trades, and credits.
-- A separate permission on staff accounts avoids rebuilding a referenced table.
ALTER TABLE accounts ADD COLUMN clearing_access INTEGER NOT NULL DEFAULT 0 CHECK(clearing_access IN (0,1) AND (clearing_access=0 OR role='broker'));
--> statement-breakpoint
CREATE TABLE clearing_orders(
 id TEXT PRIMARY KEY,
 student TEXT NOT NULL REFERENCES accounts(id),
 broker TEXT NOT NULL REFERENCES accounts(id),
 symbol TEXT NOT NULL REFERENCES shares(symbol),
 side TEXT NOT NULL CHECK(side IN ('buy','sell')),
 qty INTEGER NOT NULL CHECK(qty>0),
 price INTEGER NOT NULL CHECK(price>0),
 total INTEGER NOT NULL CHECK(total=qty*price),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','settled','rejected')),
 submitted_at TEXT NOT NULL,
 decided_at TEXT,
 decided_by TEXT REFERENCES accounts(id),
 reason TEXT,
 CHECK((status='pending' AND decided_at IS NULL AND decided_by IS NULL AND reason IS NULL) OR (status='settled' AND decided_at IS NOT NULL AND decided_by IS NOT NULL AND reason IS NULL) OR (status='rejected' AND decided_at IS NOT NULL AND decided_by IS NOT NULL AND length(trim(reason))>=3))
);
--> statement-breakpoint
CREATE INDEX clearing_status_date ON clearing_orders(status,submitted_at);
--> statement-breakpoint
CREATE INDEX clearing_student_status ON clearing_orders(student,status,symbol);
--> statement-breakpoint
CREATE INDEX clearing_broker_date ON clearing_orders(broker,submitted_at);
--> statement-breakpoint
CREATE TRIGGER clearing_submit_validate BEFORE INSERT ON clearing_orders BEGIN
 SELECT CASE WHEN NEW.status!='pending' THEN RAISE(ABORT,'Order must enter the clearing queue') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM trades WHERE id=NEW.id) THEN RAISE(ABORT,'Order reference already used') END;
 SELECT CASE WHEN (SELECT market FROM config WHERE id=1)!='open' THEN RAISE(ABORT,'Market is not open') END;
 SELECT CASE WHEN (SELECT scheduled FROM config WHERE id=1)=1 AND (strftime('%H:%M','now','+5 hours','+30 minutes')<(SELECT trading_start FROM config WHERE id=1) OR strftime('%H:%M','now','+5 hours','+30 minutes')>=(SELECT trading_end FROM config WHERE id=1)) THEN RAISE(ABORT,'Outside trading hours') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.broker AND role='broker' AND clearing_access=0 AND active=1 AND (mock=0 OR (SELECT demo_login FROM config WHERE id=1)=1)) THEN RAISE(ABORT,'Broker inactive') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.student AND role='student' AND active=1 AND (mock=0 OR (SELECT demo_login FROM config WHERE id=1)=1)) THEN RAISE(ABORT,'Student inactive') END;
 SELECT CASE WHEN NEW.qty>(SELECT max_order FROM config WHERE id=1) THEN RAISE(ABORT,'Order limit exceeded') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM shares WHERE symbol=NEW.symbol AND price=NEW.price AND active=1) THEN RAISE(ABORT,'Price changed or share suspended') END;
 SELECT CASE WHEN NEW.side='buy' AND (SELECT balance FROM accounts WHERE id=NEW.student)-COALESCE((SELECT SUM(total) FROM clearing_orders WHERE student=NEW.student AND status='pending' AND side='buy'),0)<NEW.total THEN RAISE(ABORT,'Insufficient available credits (pending orders reserve credits)') END;
 SELECT CASE WHEN NEW.side='sell' AND COALESCE((SELECT qty FROM holdings WHERE student=NEW.student AND symbol=NEW.symbol),0)-COALESCE((SELECT SUM(qty) FROM clearing_orders WHERE student=NEW.student AND symbol=NEW.symbol AND status='pending' AND side='sell'),0)<NEW.qty THEN RAISE(ABORT,'Insufficient available shares (pending orders reserve shares)') END;
END;
--> statement-breakpoint
CREATE TRIGGER clearing_submit_audit AFTER INSERT ON clearing_orders BEGIN
 INSERT INTO audit(actor,action,object,details,created_at) VALUES(NEW.broker,'Order submitted for clearing',NEW.id,NEW.side||' '||NEW.qty||' '||NEW.symbol||' at '||NEW.price,NEW.submitted_at);
END;
--> statement-breakpoint
CREATE TRIGGER clearing_transition_validate BEFORE UPDATE ON clearing_orders BEGIN
 SELECT CASE WHEN OLD.status!='pending' OR NEW.status NOT IN ('settled','rejected') THEN RAISE(ABORT,'Order has already been decided') END;
 SELECT CASE WHEN NEW.id!=OLD.id OR NEW.student!=OLD.student OR NEW.broker!=OLD.broker OR NEW.symbol!=OLD.symbol OR NEW.side!=OLD.side OR NEW.qty!=OLD.qty OR NEW.price!=OLD.price OR NEW.total!=OLD.total OR NEW.submitted_at!=OLD.submitted_at THEN RAISE(ABORT,'Order details cannot be changed') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.decided_by AND active=1 AND (role='admin' OR (role='broker' AND clearing_access=1)) AND (mock=0 OR (SELECT demo_login FROM config WHERE id=1)=1)) OR NEW.decided_by=NEW.broker THEN RAISE(ABORT,'Clearing approval permission required') END;
 SELECT CASE WHEN NEW.status='rejected' AND (NEW.reason IS NULL OR length(trim(NEW.reason))<3 OR length(NEW.reason)>240) THEN RAISE(ABORT,'Rejection reason required') END;
 SELECT CASE WHEN NEW.status='settled' AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.student AND role='student' AND active=1 AND (mock=0 OR (SELECT demo_login FROM config WHERE id=1)=1)) THEN RAISE(ABORT,'Student inactive') END;
 SELECT CASE WHEN NEW.status='settled' AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.broker AND role='broker' AND clearing_access=0 AND active=1 AND (mock=0 OR (SELECT demo_login FROM config WHERE id=1)=1)) THEN RAISE(ABORT,'Broker inactive') END;
 SELECT CASE WHEN NEW.status='settled' AND NOT EXISTS(SELECT 1 FROM shares WHERE symbol=NEW.symbol AND active=1) THEN RAISE(ABORT,'Share suspended') END;
END;
--> statement-breakpoint
DROP TRIGGER trade_validate;
--> statement-breakpoint
CREATE TRIGGER trade_validate BEFORE INSERT ON trades WHEN NEW.seed=0 BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM clearing_orders o JOIN accounts a ON a.id=o.decided_by WHERE o.id=NEW.id AND o.status='settled' AND o.student=NEW.student AND o.broker=NEW.broker AND o.symbol=NEW.symbol AND o.side=NEW.side AND o.qty=NEW.qty AND o.price=NEW.price AND o.total=NEW.total AND o.decided_at=NEW.created_at AND a.active=1 AND (a.role='admin' OR (a.role='broker' AND a.clearing_access=1)) AND (a.mock=0 OR (SELECT demo_login FROM config WHERE id=1)=1) AND o.decided_by!=o.broker) THEN RAISE(ABORT,'Clearing approval required') END;
 SELECT CASE WHEN NEW.side='buy' AND (SELECT balance FROM accounts WHERE id=NEW.student)-COALESCE((SELECT SUM(total) FROM clearing_orders WHERE student=NEW.student AND status='pending' AND side='buy'),0)<NEW.total THEN RAISE(ABORT,'Insufficient available credits') END;
 SELECT CASE WHEN NEW.side='sell' AND COALESCE((SELECT qty FROM holdings WHERE student=NEW.student AND symbol=NEW.symbol),0)-COALESCE((SELECT SUM(qty) FROM clearing_orders WHERE student=NEW.student AND symbol=NEW.symbol AND status='pending' AND side='sell'),0)<NEW.qty THEN RAISE(ABORT,'Insufficient available shares') END;
END;
--> statement-breakpoint
CREATE TRIGGER clearing_settle AFTER UPDATE OF status ON clearing_orders WHEN NEW.status='settled' BEGIN
 INSERT INTO trades(id,student,broker,symbol,side,qty,price,total,created_at) VALUES(NEW.id,NEW.student,NEW.broker,NEW.symbol,NEW.side,NEW.qty,NEW.price,NEW.total,NEW.decided_at);
 INSERT INTO audit(actor,action,object,details,created_at) VALUES(NEW.decided_by,'Clearing settlement approved',NEW.id,NEW.side||' '||NEW.qty||' '||NEW.symbol||' | locked quote '||NEW.price,NEW.decided_at);
END;
--> statement-breakpoint
CREATE TRIGGER clearing_reject AFTER UPDATE OF status ON clearing_orders WHEN NEW.status='rejected' BEGIN
 INSERT INTO audit(actor,action,object,details,created_at) VALUES(NEW.decided_by,'Clearing order rejected',NEW.id,NEW.reason,NEW.decided_at);
END;
--> statement-breakpoint
CREATE TRIGGER clearing_credit_reserve BEFORE INSERT ON credits WHEN NEW.amount<0 BEGIN
 SELECT CASE WHEN (SELECT balance FROM accounts WHERE id=NEW.student)+NEW.amount<COALESCE((SELECT SUM(total) FROM clearing_orders WHERE student=NEW.student AND side='buy' AND status='pending'),0) THEN RAISE(ABORT,'Credits are reserved for pending orders') END;
END;
--> statement-breakpoint
-- The existing exchange is a private mock environment. Never create this account
-- in a database whose demo logins are disabled.
INSERT INTO accounts(id,name,role,clearing_access,password,active,mock,created_at,updated_at)
SELECT 'CLEAR001','Clearing House Officer','broker',1,'144e84a212d1ff5c7ba94231e6ead223:56590f58111856116446161b2182be8701b915f7bdaaa7f61206472d9cc16122',1,1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE EXISTS(SELECT 1 FROM config WHERE id=1 AND demo_login=1) AND NOT EXISTS(SELECT 1 FROM accounts WHERE id='CLEAR001');
