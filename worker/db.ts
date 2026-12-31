// @ts-nocheck
import { Pool } from 'pg';

const PG_POOLS = new Map<string, Pool>();

function getPool(connectionString: string): Pool {
  let pool = PG_POOLS.get(connectionString);
  if (!pool) {
    pool = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 15000,
    });
    PG_POOLS.set(connectionString, pool);
  }
  return pool;
}

function normalizeRow(row: any) {
  if (!row || typeof row !== 'object') return row;
  const out: any = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      out[k] = v.toISOString();
    } else if (typeof v === 'string' && /^-?\d+$/.test(v) && [
      'balance', 'initial_credit', 'price', 'previous', 'opening', 'high', 'low',
      'cost', 'total', 'amount', 'net', 'value', 'baseline', 'flow', 'growth',
      'trades', 'volume', 'traders', 'pending', 'pending_value', 'settled',
      'settled_value', 'rejected', 'reserved', 'reserved_qty', 'students',
      'brokers', 'officers', 'classes', 'trial_accounts', 'existing_campus_trades',
      'launch_price', 'expires', 'window_ms', 'n', 'qty', 'count', 'class',
      'active', 'mock', 'clearing_access', 'max_order', 'max_change', 'scheduled',
      'demo_login', 'initialized', 'published', 'archived', 'seed', 'trial_identity',
    ].includes(k)) {
      out[k] = Number(v);
    } else if (k === 'trial_identity') {
      out[k] = v ? 1 : 0;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function toPgSql(sql: string) {
  let idx = 0;
  let out = sql
    .replace(/\bWHERE\s+changes\(\)=1\b/gi, '')
    .replace(/\bs\.user\b/gi, 's.user_id')
    .replace(/\bsessions\.user\b/gi, 'sessions.user_id')
    .replace(/INSERT INTO sessions\(hash,user,expires\)/gi, 'INSERT INTO sessions(hash,user_id,expires)')
    .replace(/UPDATE sessions SET user=/gi, 'UPDATE sessions SET user_id=')
    .replace(/WHERE user=/gi, 'WHERE user_id=')
    .replace(/DELETE FROM sessions WHERE user=/gi, 'DELETE FROM sessions WHERE user_id=')
    .replace(/DELETE FROM sessions WHERE user\s+IN/gi, 'DELETE FROM sessions WHERE user_id IN')
    .replace(/\blogin_attempts\(key,count,window\)/gi, 'login_attempts(key,count,window_ms)')
    .replace(/\batt\.window\b/gi, 'att.window_ms')
    .replace(/\bexcluded\.window\b/gi, 'excluded.window_ms')
    .replace(/\bELSE count\+1\b/gi, 'ELSE login_attempts.count+1')
    .replace(/\bWHEN window</gi, 'WHEN login_attempts.window_ms<')
    .replace(/\bwindow=CASE/gi, 'window_ms=CASE')
    .replace(/ELSE window END/gi, 'ELSE login_attempts.window_ms END')
    .replace(/COALESCE\(\(SELECT launch_at FROM config WHERE id=1\),''\)/gi, "COALESCE((SELECT launch_at FROM config WHERE id=1),'1970-01-01T00:00:00Z'::timestamptz)")
    .replace(/date\(created_at,'\+5 hours','\+30 minutes'\)=\?/gi, "TO_CHAR(created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD')=?");
  return out.replace(/\?/g, () => `$${++idx}`);
}

export function createDbAdapter(env: any) {
  const url = env?.DATABASE_URL || (typeof process !== 'undefined' ? process.env?.DATABASE_URL : '');
  if (url) {
    const pool = getPool(url);
    const makeStmt = (sql: string, params: any[] = []) => ({
      sql,
      params,
      bind(...v: any[]) {
        return makeStmt(sql, v);
      },
      async all() {
        const res = await pool.query(toPgSql(sql), params);
        return { results: res.rows.map(normalizeRow), meta: { changes: res.rowCount ?? 0 } };
      },
      async first() {
        const res = await pool.query(toPgSql(sql), params);
        return res.rows[0] ? normalizeRow(res.rows[0]) : null;
      },
      async run() {
        const res = await pool.query(toPgSql(sql), params);
        return { results: res.rows.map(normalizeRow), meta: { changes: res.rowCount ?? 0 } };
      },
    });
    return {
      isPostgres: true,
      prepare: (sql: string) => makeStmt(sql),
      async withTransaction(fn: (tx: any) => Promise<any>) {
        const client = await pool.connect();
        const txStmt = (sql: string, params: any[] = []) => ({
          sql,
          params,
          bind(...v: any[]) {
            return txStmt(sql, v);
          },
          async all() {
            const res = await client.query(toPgSql(sql), params);
            return { results: res.rows.map(normalizeRow), meta: { changes: res.rowCount ?? 0 } };
          },
          async first() {
            const res = await client.query(toPgSql(sql), params);
            return res.rows[0] ? normalizeRow(res.rows[0]) : null;
          },
          async run() {
            const res = await client.query(toPgSql(sql), params);
            return { results: res.rows.map(normalizeRow), meta: { changes: res.rowCount ?? 0 } };
          },
        });
        const tx = {
          isPostgres: true,
          prepare: (sql: string) => txStmt(sql),
          async batch(stmts: any[]) {
            const results = [];
            for (const st of stmts) {
              const res = await client.query(toPgSql(st.sql), st.params);
              results.push({ results: res.rows.map(normalizeRow), meta: { changes: res.rowCount ?? 0 } });
            }
            return results;
          },
        };
        try {
          await client.query('BEGIN');
          const out = await fn(tx);
          await client.query('COMMIT');
          return out;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      async batch(stmts: any[]) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const results = [];
          let prevChanges = 0;
          for (const st of stmts) {
            const conditional = /\bWHERE\s+changes\(\)=1\b/i.test(st.sql);
            if (conditional && prevChanges !== 1) {
              results.push({ results: [], meta: { changes: 0 } });
              continue;
            }
            const res = await client.query(toPgSql(st.sql), st.params);
            prevChanges = res.rowCount ?? 0;
            results.push({ results: res.rows.map(normalizeRow), meta: { changes: prevChanges } });
          }
          await client.query('COMMIT');
          return results;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
    };
  }
  return env?.DB || null;
}
