-- Add a one-way, audited campus launch boundary. Historical trial records are retained.
ALTER TABLE config ADD COLUMN launch_at TEXT;
--> statement-breakpoint
ALTER TABLE config ADD COLUMN launch_price INTEGER CHECK(launch_price IS NULL OR launch_price BETWEEN 100 AND 1000000000);
--> statement-breakpoint
ALTER TABLE config ADD COLUMN launch_by TEXT REFERENCES accounts(id);
--> statement-breakpoint
ALTER TABLE price_history ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1));
--> statement-breakpoint
ALTER TABLE signals ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1));
--> statement-breakpoint
-- Recognize legacy trial identities even if an older password-reset path cleared mock.
CREATE VIEW ccx_trial_accounts AS
 SELECT id FROM accounts a WHERE role!='admin' AND (mock=1 OR EXISTS(SELECT 1 FROM trades t WHERE t.seed=1 AND (t.student=a.id OR t.broker=a.id)) OR (id='CLEAR001' AND name='Clearing House Officer' AND EXISTS(SELECT 1 FROM trades WHERE seed=1)));
--> statement-breakpoint
CREATE TRIGGER ccx_keep_trial_identity BEFORE UPDATE OF mock ON accounts WHEN OLD.role!='admin' AND OLD.mock=1 AND NEW.mock=0
BEGIN SELECT RAISE(ABORT,'Trial accounts cannot become campus accounts'); END;
--> statement-breakpoint
CREATE TRIGGER ccx_no_trial_reactivation BEFORE UPDATE OF active ON accounts WHEN NEW.active=1 AND EXISTS(SELECT 1 FROM ccx_trial_accounts WHERE id=NEW.id) AND (SELECT demo_login FROM config WHERE id=1)=0
BEGIN SELECT RAISE(ABORT,'Trial accounts are disabled'); END;
--> statement-breakpoint
-- Real roster accounts may be staged and activated, but cannot place orders until launch.
CREATE TRIGGER ccx_prelaunch_trade_guard BEFORE INSERT ON clearing_orders
WHEN (SELECT launch_at FROM config WHERE id=1) IS NULL
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ccx_trial_accounts WHERE id=NEW.student) OR NOT EXISTS(SELECT 1 FROM ccx_trial_accounts WHERE id=NEW.broker) THEN RAISE(ABORT,'Campus trading starts after launch') END;
END;
--> statement-breakpoint
CREATE TRIGGER ccx_launch_validate BEFORE UPDATE OF launch_at ON config
WHEN OLD.launch_at IS NULL AND NEW.launch_at IS NOT NULL
BEGIN
 SELECT CASE WHEN OLD.market!='closed' OR NEW.market!='closed' THEN RAISE(ABORT,'Close the market before launch') END;
 SELECT CASE WHEN NEW.demo_login!=0 OR NEW.launch_price IS NULL OR NEW.launch_by IS NULL THEN RAISE(ABORT,'Incomplete launch settings') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.launch_by AND role='admin' AND active=1 AND mock=0) THEN RAISE(ABORT,'Rotate the administrator password before launch') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM accounts WHERE role='student' AND active=1 AND id NOT IN(SELECT id FROM ccx_trial_accounts))<1 THEN RAISE(ABORT,'Add at least one active campus student') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM accounts WHERE role='broker' AND clearing_access=0 AND active=1 AND id NOT IN(SELECT id FROM ccx_trial_accounts))<4 THEN RAISE(ABORT,'Add four active campus brokers') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM accounts WHERE role='broker' AND clearing_access=1 AND active=1 AND id NOT IN(SELECT id FROM ccx_trial_accounts))<1 THEN RAISE(ABORT,'Add an active campus clearing officer') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM clearing_orders WHERE status='pending') THEN RAISE(ABORT,'Resolve all pending clearing orders before launch') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM trades WHERE student NOT IN(SELECT id FROM ccx_trial_accounts)) THEN RAISE(ABORT,'Existing campus trades require a reviewed transition') END;
END;
--> statement-breakpoint
CREATE TRIGGER ccx_launch_once BEFORE UPDATE ON config WHEN OLD.launch_at IS NOT NULL AND (NEW.launch_at IS NOT OLD.launch_at OR NEW.launch_price IS NOT OLD.launch_price OR NEW.launch_by IS NOT OLD.launch_by OR NEW.demo_login!=0)
BEGIN SELECT RAISE(ABORT,'Campus launch is locked; trial mode cannot be restored'); END;
--> statement-breakpoint
CREATE TRIGGER ccx_launch_apply AFTER UPDATE OF launch_at ON config WHEN OLD.launch_at IS NULL AND NEW.launch_at IS NOT NULL
BEGIN
 UPDATE accounts SET active=0,mock=1,updated_at=NEW.launch_at WHERE id IN(SELECT id FROM ccx_trial_accounts);
 DELETE FROM sessions WHERE user IN(SELECT id FROM ccx_trial_accounts);
 UPDATE price_history SET archived=1 WHERE archived=0;
 UPDATE signals SET archived=1 WHERE archived=0;
 UPDATE shares SET price=NEW.launch_price,previous=NEW.launch_price,opening=NEW.launch_price,high=NEW.launch_price,low=NEW.launch_price,active=1,updated_at=NEW.launch_at;
 INSERT INTO price_history(symbol,price,reason,actor,created_at) SELECT symbol,NEW.launch_price,'Campus opening valuation',NEW.launch_by,NEW.launch_at FROM shares;
 INSERT INTO audit(actor,action,object,details,created_at) VALUES(NEW.launch_by,'Campus season initialized','CCX','Trial accounts, announcements and valuations archived. Market closed pending official opening.',NEW.launch_at);
END;
