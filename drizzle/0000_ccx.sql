CREATE TABLE config(id INTEGER PRIMARY KEY CHECK(id=1), market TEXT NOT NULL DEFAULT 'open' CHECK(market IN ('open','paused','closed')), initial_credit INTEGER NOT NULL DEFAULT 1000000 CHECK(initial_credit>=0), max_order INTEGER NOT NULL DEFAULT 500 CHECK(max_order BETWEEN 1 AND 10000), max_change INTEGER NOT NULL DEFAULT 10 CHECK(max_change BETWEEN 1 AND 100), trading_start TEXT NOT NULL DEFAULT '09:00', trading_end TEXT NOT NULL DEFAULT '15:00', scheduled INTEGER NOT NULL DEFAULT 0 CHECK(scheduled IN (0,1)), demo_login INTEGER NOT NULL DEFAULT 1 CHECK(demo_login IN (0,1)), initialized INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE accounts(id TEXT PRIMARY KEY COLLATE NOCASE, name TEXT NOT NULL, alias TEXT UNIQUE, role TEXT NOT NULL CHECK(role IN ('admin','broker','student')), class INTEGER CHECK(class BETWEEN 1 AND 12), password TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), mock INTEGER NOT NULL DEFAULT 0 CHECK(mock IN(0,1)), balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0), initial_credit INTEGER NOT NULL DEFAULT 0 CHECK(initial_credit>=0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE shares(symbol TEXT PRIMARY KEY, class INTEGER UNIQUE NOT NULL CHECK(class BETWEEN 1 AND 12), price INTEGER NOT NULL CHECK(price>0), previous INTEGER NOT NULL CHECK(previous>0), opening INTEGER NOT NULL CHECK(opening>0), high INTEGER NOT NULL CHECK(high>0), low INTEGER NOT NULL CHECK(low>0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), updated_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE holdings(student TEXT NOT NULL REFERENCES accounts(id), symbol TEXT NOT NULL REFERENCES shares(symbol), qty INTEGER NOT NULL CHECK(qty>=0), cost INTEGER NOT NULL CHECK(cost>=0), PRIMARY KEY(student,symbol));
--> statement-breakpoint
CREATE TABLE trades(id TEXT PRIMARY KEY, student TEXT NOT NULL REFERENCES accounts(id), broker TEXT NOT NULL REFERENCES accounts(id), symbol TEXT NOT NULL REFERENCES shares(symbol), side TEXT NOT NULL CHECK(side IN('buy','sell')), qty INTEGER NOT NULL CHECK(qty>0), price INTEGER NOT NULL CHECK(price>0), total INTEGER NOT NULL CHECK(total=qty*price), created_at TEXT NOT NULL, seed INTEGER NOT NULL DEFAULT 0 CHECK(seed IN(0,1)));
--> statement-breakpoint
CREATE TABLE price_history(id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL REFERENCES shares(symbol), price INTEGER NOT NULL CHECK(price>0), reason TEXT NOT NULL, actor TEXT, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE signals(id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN('Event','Announcement','Price update','Policy')), symbol TEXT REFERENCES shares(symbol), impact TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0 CHECK(published IN(0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE credits(id TEXT PRIMARY KEY, student TEXT NOT NULL REFERENCES accounts(id), amount INTEGER NOT NULL, reason TEXT NOT NULL, actor TEXT NOT NULL REFERENCES accounts(id), created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, object TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE sessions(hash TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE login_attempts(key TEXT PRIMARY KEY, count INTEGER NOT NULL, window INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX trades_student_date ON trades(student,created_at);
--> statement-breakpoint
CREATE INDEX trades_broker_date ON trades(broker,created_at);
--> statement-breakpoint
CREATE INDEX history_symbol_date ON price_history(symbol,created_at);
--> statement-breakpoint
CREATE INDEX audit_date ON audit(created_at);
--> statement-breakpoint
CREATE TRIGGER trade_validate BEFORE INSERT ON trades WHEN NEW.seed=0 BEGIN
 SELECT CASE WHEN (SELECT market FROM config WHERE id=1)!='open' THEN RAISE(ABORT,'Market is not open') END;
 SELECT CASE WHEN (SELECT scheduled FROM config WHERE id=1)=1 AND (strftime('%H:%M','now','+5 hours','+30 minutes')<(SELECT trading_start FROM config WHERE id=1) OR strftime('%H:%M','now','+5 hours','+30 minutes')>=(SELECT trading_end FROM config WHERE id=1)) THEN RAISE(ABORT,'Outside trading hours') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.broker AND role='broker' AND active=1) THEN RAISE(ABORT,'Broker inactive') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.student AND role='student' AND active=1) THEN RAISE(ABORT,'Student inactive') END;
 SELECT CASE WHEN NEW.qty>(SELECT max_order FROM config WHERE id=1) THEN RAISE(ABORT,'Order limit exceeded') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM shares WHERE symbol=NEW.symbol AND price=NEW.price AND active=1) THEN RAISE(ABORT,'Price changed or share suspended') END;
 SELECT CASE WHEN NEW.side='buy' AND (SELECT balance FROM accounts WHERE id=NEW.student)<NEW.total THEN RAISE(ABORT,'Insufficient credits') END;
 SELECT CASE WHEN NEW.side='sell' AND COALESCE((SELECT qty FROM holdings WHERE student=NEW.student AND symbol=NEW.symbol),0)<NEW.qty THEN RAISE(ABORT,'Insufficient shares') END;
END;
--> statement-breakpoint
CREATE TRIGGER trade_apply AFTER INSERT ON trades BEGIN
 UPDATE accounts SET balance=balance+CASE WHEN NEW.side='sell' THEN NEW.total ELSE -NEW.total END, updated_at=NEW.created_at WHERE id=NEW.student;
 INSERT INTO holdings(student,symbol,qty,cost) SELECT NEW.student,NEW.symbol,NEW.qty,NEW.total WHERE NEW.side='buy' ON CONFLICT(student,symbol) DO UPDATE SET qty=qty+NEW.qty,cost=cost+NEW.total;
 UPDATE holdings SET cost=CASE WHEN qty=NEW.qty THEN 0 ELSE CAST(ROUND(cost*(qty-NEW.qty)*1.0/qty) AS INTEGER) END,qty=qty-NEW.qty WHERE NEW.side='sell' AND student=NEW.student AND symbol=NEW.symbol;
 INSERT INTO audit(actor,action,object,details,created_at) VALUES(NEW.broker,'Order executed',NEW.id,NEW.side||' '||NEW.qty||' '||NEW.symbol,NEW.created_at);
END;
--> statement-breakpoint
CREATE TRIGGER credits_apply AFTER INSERT ON credits BEGIN
 UPDATE accounts SET balance=balance+NEW.amount,updated_at=NEW.created_at WHERE id=NEW.student AND role='student';
 INSERT INTO audit(actor,action,object,details,created_at) VALUES(NEW.actor,'Credit adjustment',NEW.student,NEW.reason,NEW.created_at);
END;
