# CCX — Caliph Campus Exchange

A campus exchange for Caliph Life School's Commerce Department. This is a working, database-backed implementation with fictional training accounts. No real-money payments or withdrawals are supported.

## Test accounts (fictional data ONLY)

| Role | ID | Password |
|---|---|---|
| Admin (head) | ADMIN | CCX-Admin-2026! |
| Broker | BRK001 to BRK004 | CCX-Broker-2026! |
| Student | STU024 | CCX-Student-2026! |
| Clearing officer | CLEAR001 | CCX-Clearing-2026! |

Broker test verification: STU024, Nabil Nasser. The database is populated at first request with 12 classes, 48 fictional students, four brokers, 48 historical orders, valuation history, signals and an administrator. The sign-in screen can fill the four featured test accounts.

## Application

- Public market overview, class shares/detail, signals and anonymized monthly/yearly rankings.
- Student account: credits, holdings and transaction records.
- Broker terminal: exact student ID/name lookup, validated pending buy/sell orders, receipt export, and broker-only order history.
- Clearing House: authorized officers and admins approve or reject pending orders. Submission reserves available credits or held shares and locks the quote; approval alone atomically settles the trade. Rejection releases reservations. Approval remains possible after the market closes.
- Admin: open/pause/close market, adjust valuations with reasons and limits, manage students/brokers, add or deduct credits, import simple CSV, publish/draft announcements, report and audit export, exchange settings and password rotation.
- SQLite/D1 database, secure HttpOnly sessions, salted PBKDF2 hashes, role enforcement, login attempt limiting, atomic ledger triggers, idempotent order identifiers, and stale price rejection. Market data polls every 12 seconds.

## Run locally

Requires Node 22.13+ (Node 24 used), npm, and Cloudflare Wrangler. Install with `npm ci`; `npm run build`. Cloudflare local DB migration (once for a new state):

```sh
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_ccx.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0001_clearing_house.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0002_launch_centre.sql
npm run start
```

Open the URL printed by Wrangler. `node scripts/test-api.mjs` runs isolated SQLite API smoke tests without touching runtime data.

## Deploy

The included `dist/` contains the compiled Worker and client assets; `.openai/hosting.json` declares the existing private Sites project and D1 binding. Cloudflare/Sites must provision the `DB` binding and apply all files in `drizzle/` in ascending order before serving (apply only the new migration to an existing initialized database). For independent Cloudflare deployment, create your own D1 database, replace the generated wrangler database ID with your own, and apply the migration; do not deploy the placeholder ID.

**Campus rollout checklist:** keep the evaluation build private; change the department head password in Settings; import the actual roster and provision unique passwords, initialize the campus session in Launch Centre, configure trading hours and credits, verify backups/restore, review privacy and security with school administrators, test concurrent broker sessions and mobile devices, and deploy with the correct authorized audience. Fictional historical valuations and transaction records are sample data, not real school activities. A full independent security and load test has not been performed. Launch Centre preserves trial records but excludes them from live prices, announcements, holdings and rankings. The test dataset should not be exposed publicly. For a fresh production database, configure the environment value `CCX_DEMO_MODE=0` and a secret `CCX_BOOTSTRAP_PASSWORD` of at least 14 characters **before the first request**. The first request seeds only the ADMIN account and exactly 12 classes at 100 CC with trading closed. No mock students, brokers, orders or news are created. Store the bootstrap password securely, then rotate it through Settings after first sign-in.

## Campus launch

The owner-private deployment is a trial environment until the department head initializes the campus season. **Do not share trial credentials or load real roster data under the published test administrator password.** The Launch Centre is available in the administrator sidebar.

1. Use Exchange Settings to rotate the administrator password (12+ unique characters, never a built-in trial password).
2. Set the starting credit allocation, daily valuation limit and trading hours.
3. Register the actual roster and four or more brokers, plus at least one Clearing House officer. Do not mark actual accounts as trial. For students, download the CSV template and import up to 5,000 rows per upload in small batches. Each account needs a unique ID and private initial password. Existing trial IDs remain reserved in archived records.
4. Close the market and resolve every pending order. The Launch Centre checks prerequisites in the database.
5. Export the accounting record set and arrange a proper hosting database backup. The in-app JSON export deliberately excludes credential hashes and sessions; it is not a full restore image.
6. Enter the opening valuation, reauthenticate as administrator and confirm initialization. This archives all pre-launch price history and announcements, suspends trial identities, invalidates their sessions, and starts all 12 listings at the selected price without deleting historical records. A transition with existing actual trades is blocked to avoid silently resetting their valuation history.
7. Confirm the school's access policy, real roster, staff logins, permissions and privacy. Use the admin Market control to open the market only after the opening-day briefing and checks. The site itself remains owner-private until the owner authorizes an appropriate audience.

Campus accounts may be prepared during the trial; their orders cannot be submitted until initialization. Trial brokers cannot verify real student accounts. Once initialized, trial mode cannot be re-enabled. The launch screen does not change the hosting audience. A security/load review and database restore exercise with the actual school deployment are recommended before a campus-wide opening.
