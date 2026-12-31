// @ts-nocheck
import { createDbAdapter } from './db';
import { computeValuation, circuitBand, dsrAdjustment, FORMULA_VERSION } from './pricing-engine';
const ADMIN_SEED_ID = 'ADMIN786';
const ADMIN_SEED_HASH = 'f7b0bf057dbb391fd9604800d5739d13:bc4967b808fc539d0de9766b55e04b6c5d3efe08498090cf5d1ce4a9a3060406';
const now=()=>new Date().toISOString(), istDay=(t)=>new Date(new Date(t).getTime()+19800000).toISOString().slice(0,10), num=(n)=>Number(n), uuid=()=>crypto.randomUUID();
const enc=new TextEncoder();const hex=(a)=>Array.from(new Uint8Array(a),n=>n.toString(16).padStart(2,'0')).join('');const unhex=s=>Uint8Array.from(s.match(/../g)||[],s=>parseInt(s,16));
async function digest(s){return hex(await crypto.subtle.digest('SHA-256',enc.encode(s)))}
async function passwordHash(pass,salt=hex(crypto.getRandomValues(new Uint8Array(16)))){const key=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveBits']);return salt+':'+hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:unhex(salt),iterations:100000,hash:'SHA-256'},key,256))}
function equal(a,b){if(a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0}
function err(s,status=400){throw Object.assign(new Error(s),{status})}
const roleFor=a=>a?.role==='broker'&&a.clearing_access===1?'clearing':a?.role;
const safeAccount=a=>a?{id:a.id,name:a.name,role:roleFor(a),class:a.class,alias:a.alias,active:a.active,balance:a.balance,initial_credit:a.initial_credit,mock:0,created_at:a.created_at}:null;
const JSONH={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'};
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{...JSONH,...extra}});
const q=(db,sql,...v)=>db.prepare(sql).bind(...v);const all=async(db,sql,...v)=>(await q(db,sql,...v).all()).results||[];const one=(db,sql,...v)=>q(db,sql,...v).first();const run=(db,sql,...v)=>q(db,sql,...v).run();
const validText=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.trim().length<=max;
const knownTrialPassword=v=>typeof v==='string'&&/^CCX-(Admin|Student|Broker|Clearing)-2026!$/i.test(v);
const strongPassword=v=>typeof v==='string'&&v.trim().length>=1&&v.length<=128;
const idFormat=/^[A-Za-z0-9_-]{2,32}$/;const symFormat=/^[A-Z0-9_-]{2,16}$/;
async function seed(db,env){
 if(await one(db,'SELECT id FROM config WHERE id=1'))return;
 const t=now(),batch=[
  q(db,'INSERT INTO accounts(id,name,role,clearing_access,password,active,mock,balance,initial_credit,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',ADMIN_SEED_ID,'Administrator','admin',0,ADMIN_SEED_HASH,1,0,0,0,t,t),
  q(db,"INSERT INTO config(id,market,demo_login,initialized,launch_at,launch_price,launch_by) VALUES(1,'closed',0,1,?,10000,?)",t,ADMIN_SEED_ID)
 ];
 for(let i=1;i<=12;i++){
  const symbol='CLS'+String(i).padStart(2,'0');
  batch.push(
   q(db,'INSERT INTO shares(symbol,class,price,previous,opening,high,low,updated_at) VALUES(?,?,?,?,?,?,?,?)',symbol,i,10000,10000,10000,10000,10000,t),
   q(db,'INSERT INTO price_history(symbol,price,reason,actor,created_at) VALUES(?,?,?,?,?)',symbol,10000,'Initial listing',ADMIN_SEED_ID,t)
  );
 }
 batch.push(q(db,"INSERT INTO audit(actor,action,object,details,created_at) VALUES('SYSTEM','Exchange initialized','CCX','Fresh production database',?)",t));
 try{await db.batch(batch)}catch(e){if(!await one(db,'SELECT id FROM config WHERE id=1'))throw e}
}
async function initialize(db,env){await seed(db,env)}
function cookie(req){return req.headers.get('Cookie')?.match(/(?:^|;\s*)ccx_session=([^;]+)/)?.[1]||''}
async function current(req,db){let token=cookie(req);if(!token||! /^[a-f0-9]{64}$/.test(token))return null;return one(db,"SELECT a.*,EXISTS(SELECT 1 FROM ccx_trial_accounts t WHERE t.id=a.id) trial_identity FROM sessions s JOIN accounts a ON a.id=s.user CROSS JOIN config c WHERE s.hash=? AND s.expires>? AND a.active=1 AND ((a.mock=0 AND a.id NOT IN(SELECT id FROM ccx_trial_accounts)) OR c.demo_login=1)",await digest(token),Date.now())}
function requireRole(a,...roles){if(!a)err('Sign in to continue',401);if(!roles.includes(roleFor(a)))err('Access denied',403);return a}
const marketStatus=c=>{if(c.market!=='open')return c.market;if(!c.scheduled)return 'open';let h=new Date(Date.now()+19800000).toISOString().slice(11,16);return h>=c.trading_start&&h<c.trading_end?'open':'closed'};
const audit=(db,actor,action,obj,details='')=>q(db,'INSERT INTO audit(actor,action,object,details,created_at) VALUES(?,?,?,?,?)',actor,action,obj,String(details),now());
async function portfolio(db,id){const student=await one(db,"SELECT * FROM accounts WHERE id=? AND role='student'",id);if(!student)err('Student not found',404);const holdings=await all(db,"SELECT h.*,s.price,s.class,s.previous,COALESCE((SELECT SUM(o.qty) FROM clearing_orders o WHERE o.student=h.student AND o.symbol=h.symbol AND o.side='sell' AND o.status='pending'),0) reserved_qty FROM holdings h JOIN shares s ON s.symbol=h.symbol WHERE h.student=? AND h.qty>0 ORDER BY h.symbol DESC",student.id);const trades=await all(db,'SELECT id,symbol,side,qty,price,total,created_at,broker FROM trades WHERE student=? ORDER BY created_at DESC LIMIT 100',student.id);let credit=(await one(db,'SELECT COALESCE(SUM(amount),0) AS net FROM credits WHERE student=?',id)).net;let value=holdings.reduce((s,h)=>s+h.qty*h.price,0),total=student.balance+value,contributed=student.initial_credit+credit;const ledger=await all(db,'SELECT symbol,side,qty,total,created_at FROM trades WHERE student=? ORDER BY created_at',student.id),grants=await all(db,'SELECT amount,created_at FROM credits WHERE student=? ORDER BY created_at',student.id),allShares=await all(db,'SELECT symbol,opening,price FROM shares'),h=await all(db,'SELECT symbol,price,created_at FROM price_history WHERE archived=0 ORDER BY created_at,id');let performance=[],positions={},cash=student.initial_credit,li=0,ci=0,hi=0,prices=Object.fromEntries(allShares.map(x=>[x.symbol,x.opening]));let start=Math.max(new Date(student.created_at).getTime(),Date.now()-30*86400000);for(let i=0;i<31;i++){let at=new Date(start+(Date.now()-start)*i/30).toISOString();while(li<ledger.length&&ledger[li].created_at<=at){let x=ledger[li++];cash+=x.side==='buy'?-x.total:x.total;positions[x.symbol]=(positions[x.symbol]||0)+(x.side==='buy'?x.qty:-x.qty)}while(ci<grants.length&&grants[ci].created_at<=at)cash+=grants[ci++].amount;while(hi<h.length&&h[hi].created_at<=at){let x=h[hi++];prices[x.symbol]=x.price}performance.push({time:at,price:i===30?total:cash+Object.entries(positions).reduce((n,[s,q])=>n+q*(prices[s]||0),0)})}const orders=await all(db,"SELECT *,submitted_at AS created_at FROM clearing_orders WHERE student=? ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END,submitted_at DESC LIMIT 150",student.id),reserved=(await one(db,"SELECT COALESCE(SUM(total),0) amount FROM clearing_orders WHERE student=? AND status='pending' AND side='buy'",student.id)).amount;return {student:safeAccount(student),holdings,trades,orders,reserved,available_balance:student.balance-reserved,value,total,contributed,performance,return_pct:contributed>0?(total-contributed)*100/contributed:0}}
async function leaderboard(db,period){const local=istDay(now()),cfg=await one(db,'SELECT launch_at FROM config WHERE id=1'),periodStart=new Date((period==='annual'?local.slice(0,4)+'-01-01':local.slice(0,7)+'-01')+'T00:00:00+05:30').toISOString(),start=cfg.launch_at&&cfg.launch_at>periodStart?cfg.launch_at:periodStart;const rows=await all(db,`WITH prior AS (SELECT student,symbol,SUM(CASE side WHEN 'buy' THEN qty ELSE -qty END) qty FROM trades WHERE created_at<? GROUP BY student,symbol), startstock AS (SELECT p.student,SUM(p.qty*COALESCE((SELECT price FROM price_history h WHERE h.symbol=p.symbol AND h.created_at<? ORDER BY h.created_at DESC,h.id DESC LIMIT 1),s.opening)) value FROM prior p JOIN shares s ON s.symbol=p.symbol GROUP BY p.student), tradesummary AS (SELECT student,SUM(CASE WHEN created_at<? THEN CASE side WHEN 'sell' THEN total ELSE -total END ELSE 0 END) cash_prior,SUM(CASE WHEN created_at>=? THEN 1 ELSE 0 END) trades FROM trades GROUP BY student), creditssummary AS (SELECT student,SUM(CASE WHEN created_at<? THEN amount ELSE 0 END) prior,SUM(CASE WHEN created_at>=? THEN amount ELSE 0 END) recent FROM credits GROUP BY student), currentstock AS(SELECT h.student,SUM(h.qty*s.price) value FROM holdings h JOIN shares s ON s.symbol=h.symbol GROUP BY h.student) SELECT a.alias,a.class,a.balance+COALESCE(cs.value,0) total,a.initial_credit+COALESCE(cr.prior,0)+COALESCE(ts.cash_prior,0)+COALESCE(ss.value,0) baseline,COALESCE(cr.recent,0) flow,COALESCE(ts.trades,0) trades FROM accounts a LEFT JOIN startstock ss ON ss.student=a.id LEFT JOIN tradesummary ts ON ts.student=a.id LEFT JOIN creditssummary cr ON cr.student=a.id LEFT JOIN currentstock cs ON cs.student=a.id WHERE a.role='student' AND a.active=1 AND (a.mock=0 OR (SELECT demo_login FROM config WHERE id=1)=1)`,start,start,start,start,start,start);return rows.map(r=>({...r,growth:r.total-r.baseline-r.flow,return_pct:r.baseline>0?100*(r.total-r.baseline-r.flow)/r.baseline:0})).filter(r=>r.trades>0).sort((a,b)=>b.return_pct-a.return_pct||b.growth-a.growth||a.alias.localeCompare(b.alias)).slice(0,100).map((r,i)=>({...r,rank:i+1}))}
const market=async(db)=>{const config=await one(db,'SELECT * FROM config WHERE id=1'),shares=await all(db,'SELECT * FROM shares ORDER BY class DESC NULLS LAST, symbol ASC'),history=await all(db,'SELECT symbol,price,created_at,reason FROM price_history WHERE archived=0 AND created_at>=? ORDER BY created_at,id',new Date(Date.now()-370*86400000).toISOString()),signals=await all(db,'SELECT id,title,category,symbol,impact,body,created_at FROM signals WHERE published=1 AND archived=0 ORDER BY created_at DESC LIMIT 100');return {status:marketStatus(config),shares,history,signals,updated_at:now(),max_order:config.max_order,max_buy_per_share:Number(config.max_buy_per_share||0),max_sell_per_order:Number(config.max_sell_per_order||0),auto_settlement:!!config.auto_settlement,test_mode:false,launch_phase:config.launch_at?'live':'preparation',launch_at:config.launch_at}};
async function accountList(db,role){return (await all(db,'SELECT id,name,alias,role,clearing_access,class,active,balance,initial_credit,mock,created_at,EXISTS(SELECT 1 FROM ccx_trial_accounts t WHERE t.id=accounts.id) trial_identity FROM accounts WHERE role=? AND clearing_access=? AND ((SELECT launch_at FROM config WHERE id=1) IS NULL OR id NOT IN(SELECT id FROM ccx_trial_accounts)) ORDER BY id LIMIT 5000',role==='clearing'?'broker':role,role==='clearing'?1:0)).map(safeAccount)}
async function launchReadiness(db){
 const c=await one(db,'SELECT * FROM config WHERE id=1');
 const counts=await one(db,"SELECT COALESCE(SUM(CASE WHEN role='student' AND active=1 AND id NOT IN(SELECT id FROM ccx_trial_accounts) THEN 1 ELSE 0 END),0) students,COALESCE(SUM(CASE WHEN role='broker' AND clearing_access=0 AND active=1 AND id NOT IN(SELECT id FROM ccx_trial_accounts) THEN 1 ELSE 0 END),0) brokers,COALESCE(SUM(CASE WHEN role='broker' AND clearing_access=1 AND active=1 AND id NOT IN(SELECT id FROM ccx_trial_accounts) THEN 1 ELSE 0 END),0) officers FROM accounts");
 const security=await one(db,"SELECT COUNT(*) n FROM accounts WHERE role='admin' AND active=1 AND mock=0");
 const pending=await one(db,"SELECT COUNT(*) n FROM clearing_orders WHERE status='pending'");
 const actual=await one(db,"SELECT COUNT(*) n FROM trades WHERE student NOT IN(SELECT id FROM ccx_trial_accounts)");
 const trial=await one(db,"SELECT COUNT(*) n FROM ccx_trial_accounts");
 const classes=await one(db,"SELECT COUNT(DISTINCT class) n FROM accounts WHERE role='student' AND active=1 AND id NOT IN(SELECT id FROM ccx_trial_accounts)");
 return {phase:c.launch_at?'live':'preparation',launch_at:c.launch_at,launch_price:c.launch_price,counts,classes:classes.n,trial_accounts:trial.n,admin_secured:security.n>0,market_closed:c.market==='closed',pending:pending.n,existing_campus_trades:actual.n,ready:!c.launch_at&&security.n>0&&c.market==='closed'&&counts.students>=1&&counts.brokers>=4&&counts.officers>=1&&!pending.n&&!actual.n};
}
async function exportRecords(db){
 const config=await one(db,'SELECT * FROM config WHERE id=1');
 const accounts=await all(db,'SELECT id,name,alias,role,clearing_access,class,active,mock,balance,initial_credit,created_at,updated_at FROM accounts ORDER BY id');
 const counts=await one(db,'SELECT (SELECT COUNT(*) FROM trades)+(SELECT COUNT(*) FROM clearing_orders)+(SELECT COUNT(*) FROM price_history)+(SELECT COUNT(*) FROM signals)+(SELECT COUNT(*) FROM credits)+(SELECT COUNT(*) FROM audit) n');
 if(counts.n>30000)err('Export exceeds the in-app limit. Arrange a database backup with the hosting administrator.',413);
 return {format:'CCX-accounting-export-v1',exported_at:now(),config,accounts,shares:await all(db,'SELECT * FROM shares'),holdings:await all(db,'SELECT * FROM holdings'),trades:await all(db,'SELECT * FROM trades'),orders:await all(db,'SELECT * FROM clearing_orders'),valuations:await all(db,'SELECT * FROM price_history'),signals:await all(db,'SELECT * FROM signals'),credits:await all(db,'SELECT * FROM credits'),audit:await all(db,'SELECT * FROM audit')};
}
async function adminData(db){const config=await one(db,'SELECT * FROM config WHERE id=1');const students=await accountList(db,'student'),brokers=await accountList(db,'broker'),officers=await accountList(db,'clearing'),pricingManagers=await accountList(db,'pricing'),signals=await all(db,'SELECT * FROM signals WHERE archived=0 ORDER BY created_at DESC LIMIT 200'),trades=await all(db,"SELECT * FROM trades WHERE created_at>=COALESCE((SELECT launch_at FROM config WHERE id=1),'') ORDER BY created_at DESC LIMIT 500"),logs=await all(db,'SELECT * FROM audit ORDER BY id DESC LIMIT 500'),stats=await one(db,"SELECT COUNT(*) trades,COALESCE(SUM(total),0) volume, COUNT(DISTINCT student) traders FROM trades WHERE date(created_at,'+5 hours','+30 minutes')=? AND created_at>=COALESCE((SELECT launch_at FROM config WHERE id=1),'')",istDay(now())),clearing=await clearingStats(db);return {config,students,brokers,officers,pricingManagers,signals,trades,logs,stats,clearing,launch:await launchReadiness(db)}}
async function clearingStats(db){return await one(db,"SELECT COALESCE(SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END),0) pending,COALESCE(SUM(CASE WHEN status='pending' THEN total ELSE 0 END),0) pending_value,COALESCE(SUM(CASE WHEN status='settled' THEN 1 ELSE 0 END),0) settled,COALESCE(SUM(CASE WHEN status='settled' THEN total ELSE 0 END),0) settled_value,COALESCE(SUM(CASE WHEN status='rejected' THEN 1 ELSE 0 END),0) rejected FROM clearing_orders WHERE submitted_at>=COALESCE((SELECT launch_at FROM config WHERE id=1),'')")}
async function clearingData(db){const orders=await all(db,"SELECT o.*,o.submitted_at AS created_at,s.name student_name,b.name broker_name,a.name decider_name FROM clearing_orders o JOIN accounts s ON s.id=o.student JOIN accounts b ON b.id=o.broker LEFT JOIN accounts a ON a.id=o.decided_by WHERE o.submitted_at>=COALESCE((SELECT launch_at FROM config WHERE id=1),'') ORDER BY CASE o.status WHEN 'pending' THEN 0 ELSE 1 END,CASE WHEN o.status='pending' THEN o.submitted_at END ASC,o.submitted_at DESC LIMIT 1000");return {orders,stats:await clearingStats(db)}}
async function brokerOrders(db,id){return all(db,"SELECT * FROM (SELECT id,student,broker,symbol,side,qty,price,total,status,submitted_at AS created_at,decided_at,decided_by,reason FROM clearing_orders WHERE broker=? UNION ALL SELECT id,student,broker,symbol,side,qty,price,total,'settled' AS status,created_at,created_at AS decided_at,NULL AS decided_by,NULL AS reason FROM trades WHERE broker=? AND NOT EXISTS(SELECT 1 FROM clearing_orders o WHERE o.id=trades.id)) ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END,created_at DESC LIMIT 250",id,id)}
function clearingError(e){const msg=String(e.message);for(const text of ['Market is not open','Outside trading hours','Broker inactive','Student inactive','Order limit exceeded','Price changed or share suspended','Insufficient available credits (pending orders reserve credits)','Insufficient available shares (pending orders reserve shares)','Insufficient available credits','Insufficient available shares','Share suspended','Order reference already used','Order has already been decided','Clearing approval permission required','Credits are reserved for pending orders','Rejection reason required','Campus trading starts after launch','Trial accounts are disabled','Close the market before launch','Rotate the administrator password before launch','Add at least one active campus student','Add four active campus brokers','Add an active campus clearing officer','Resolve all pending clearing orders before launch','Existing campus trades require a reviewed transition','Campus launch is locked'])if(msg.includes(text))err(text,409);throw e}
async function addAccount(db,a,actor,config){const trial=a.trial===true;if(trial&&(config.launch_at||!config.demo_login))err('Trial accounts are disabled',409);if(!trial&&actor.mock)err('Change the administrator password before adding actual campus accounts',409);const id=String(a.id||'').trim().toUpperCase(),name=String(a.name||'').trim(),role=a.role;if(!idFormat.test(id)||!validText(name,2,80)||!['student','broker','clearing','pricing'].includes(role)||!strongPassword(a.password))err('Enter a valid ID, name, role and password');const cls=role==='student'?Number(a.class):null;if(role==='student'&&(!Number.isInteger(cls)||cls<1||cls>12))err('Select a valid class');if(await one(db,'SELECT id FROM accounts WHERE id=?',id))err('That ID is already registered',409);const balance=role==='student'?config.initial_credit:0;await db.batch([q(db,'INSERT INTO accounts(id,name,alias,role,clearing_access,class,password,balance,initial_credit,mock,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',id,name,role==='student'?'Trader '+uuid().slice(0,8).toUpperCase():null,role==='clearing'?'broker':role,role==='clearing'?1:0,cls,await passwordHash(a.password),balance,balance,trial?1:0,now(),now()),audit(db,actor.id,'Account created',id,role+(trial?' (trial)':' (campus)'))]);return id}
export async function handleApi(req,env){const db=createDbAdapter(env);try{if(!db)err('Database connection unavailable. Set DATABASE_URL or configure DB binding.',503);await initialize(db,env);const url=new URL(req.url),path=url.pathname.slice(5),method=req.method;let b={};if(method==='POST'){if(req.headers.get('Origin')&&req.headers.get('Origin')!==url.origin)err('Invalid origin',403);if(!req.headers.get('Content-Type')?.startsWith('application/json'))err('JSON request required',415);if(Number(req.headers.get('Content-Length'))>200000)err('Request too large',413);const raw=await req.text();if(raw.length>200000)err('Request too large',413);try{b=JSON.parse(raw);if(!b||Array.isArray(b)||typeof b!=='object')err('Invalid JSON')}catch{err('Invalid JSON')}}else if(method!=='GET')err('Method not allowed',405);const actor=await current(req,db);
 if(path==='market'&&method==='GET')return json(await market(db));if(path==='leaderboard'&&method==='GET')return json(await leaderboard(db,url.searchParams.get('period')==='annual'?'annual':'monthly'));
 if(path.startsWith('shares/')&&path.endsWith('/breakdown')&&method==='GET'){
  const sym=decodeURIComponent(path.slice(7,-10)).trim().toUpperCase();
  if(!symFormat.test(sym))err('Invalid share symbol');
  const share=await one(db,'SELECT * FROM shares WHERE symbol=?',sym);
  if(!share)err('Share not found',404);
  const latest=await one(db,'SELECT * FROM cpi_valuations WHERE symbol=? ORDER BY id DESC LIMIT 1',sym);
  const valuations=await all(db,'SELECT * FROM cpi_valuations WHERE symbol=? ORDER BY id DESC LIMIT 15',sym);
  const depth=await one(db,"SELECT COALESCE(SUM(CASE WHEN side='buy' THEN remaining_qty ELSE 0 END),0) buy_qty,COALESCE(SUM(CASE WHEN side='sell' THEN remaining_qty ELSE 0 END),0) sell_qty FROM limit_orders WHERE symbol=? AND status IN('open','partial')",sym);
  const bids=await all(db,"SELECT limit_price price,SUM(remaining_qty) qty FROM limit_orders WHERE symbol=? AND side='buy' AND status IN('open','partial') GROUP BY limit_price ORDER BY limit_price DESC LIMIT 5",sym);
  const asks=await all(db,"SELECT limit_price price,SUM(remaining_qty) qty FROM limit_orders WHERE symbol=? AND side='sell' AND status IN('open','partial') GROUP BY limit_price ORDER BY limit_price ASC LIMIT 5",sym);
  const band=circuitBand(share.previous||share.price,10);
  return json({share,latest,valuations,dsr:dsrAdjustment(depth?.buy_qty||0,depth?.sell_qty||0),depth:{buy_qty:Number(depth?.buy_qty||0),sell_qty:Number(depth?.sell_qty||0),bids,asks},circuit:band});
 }
 if(path==='me'&&method==='GET')return json({user:safeAccount(actor)});
 if(path==='login'&&method==='POST'){const id=String(b.id||'').trim().toUpperCase(),role=b.role||'student',pass=String(b.password||'');if(!idFormat.test(id)||pass.length>128||!['admin','broker','student','clearing','pricing'].includes(role))err('Invalid credentials',401);const key=await digest(id+'|'+(req.headers.get('CF-Connecting-IP')||'local')),t=Date.now(),window=900000;const att=await one(db,'SELECT * FROM login_attempts WHERE key=?',key);if(att&&att.window>t-window&&att.count>=8)err('Too many attempts. Try again in 15 minutes.',429);await run(db,'INSERT INTO login_attempts(key,count,window) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN window<? THEN 1 ELSE count+1 END,window=CASE WHEN window<? THEN excluded.window ELSE window END',key,t,t-window,t-window);const a=await one(db,'SELECT a.*,c.demo_login,EXISTS(SELECT 1 FROM ccx_trial_accounts t WHERE t.id=a.id) trial_identity FROM accounts a CROSS JOIN config c WHERE a.id=? AND a.role=? AND a.clearing_access=?',id,role==='clearing'?'broker':role,role==='clearing'?1:0);const fake='d17c74de32986bb287107bf4142af47c:'+'0'.repeat(64),saved=a?.password||fake;const hash=await passwordHash(pass,saved.split(':')[0]);if(!a||!a.active||((a.mock||a.trial_identity)&&!a.demo_login)||!equal(hash,saved))err('Invalid credentials or inactive account',401);let token=hex(crypto.getRandomValues(new Uint8Array(32)));await db.batch([q(db,'INSERT INTO sessions(hash,user,expires) VALUES(?,?,?)',await digest(token),a.id,t+28800000),q(db,'DELETE FROM login_attempts WHERE key=?',key),q(db,'DELETE FROM sessions WHERE expires<?',t)]);return json({user:safeAccount(a)},200,{'Set-Cookie':`ccx_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800`})}
 if(path==='logout'&&method==='POST'){const token=cookie(req);if(token)await run(db,'DELETE FROM sessions WHERE hash=?',await digest(token));return json({ok:true},200,{'Set-Cookie':'ccx_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'})}
 if(path==='password'&&method==='POST'){requireRole(actor,'admin');if(!strongPassword(b.newPassword)||!validText(b.oldPassword,1,128))err('Enter current password and a new password');if(!equal(await passwordHash(b.oldPassword,actor.password.split(':')[0]),actor.password))err('Current password is incorrect',403);await db.batch([q(db,"UPDATE accounts SET password=?,mock=CASE WHEN role='admin' THEN 0 ELSE mock END,updated_at=? WHERE id=?",await passwordHash(b.newPassword),now(),actor.id),q(db,'DELETE FROM sessions WHERE user=? AND hash!=?',actor.id,await digest(cookie(req))),audit(db,actor.id,'Password changed',actor.id)]);return json({ok:true})}
 if(path==='portfolio'&&method==='GET'){requireRole(actor,'student');return json(await portfolio(db,actor.id))}
 if(path==='lookup'&&method==='POST'){requireRole(actor,'broker','admin');const s=await one(db,"SELECT id,name,password,mock,EXISTS(SELECT 1 FROM ccx_trial_accounts t WHERE t.id=accounts.id) trial_identity FROM accounts WHERE id=? AND role='student' AND active=1",String(b.id||'').trim().toUpperCase());if(!s)err('Student ID not found or inactive',404);if(roleFor(actor)==='broker'){const pass=String(b.password||'');if(!pass||!equal(await passwordHash(pass,s.password.split(':')[0]),s.password))err('Invalid student ID or password',401)}return json(await portfolio(db,s.id))}
 if(path==='broker/trades'&&method==='GET'){requireRole(actor,'broker');return json(await all(db,'SELECT * FROM trades WHERE broker=? ORDER BY created_at DESC LIMIT 200',actor.id))}
 if(path==='broker/orders'&&method==='GET'){requireRole(actor,'broker');return json(await brokerOrders(db,actor.id))}
 if(path==='trade'&&method==='POST'){requireRole(actor,'broker');const student=await one(db,"SELECT id,name,password,mock,EXISTS(SELECT 1 FROM ccx_trial_accounts t WHERE t.id=accounts.id) trial_identity FROM accounts WHERE id=? AND role='student' AND active=1",String(b.student||'').trim().toUpperCase());const pass=String(b.password||'');if(!student||!pass||!equal(await passwordHash(pass,student.password.split(':')[0]),student.password))err('Verify student ID and password first',403);let qty=Number(b.qty),price=Number(b.price),symbol=String(b.symbol),side=String(b.side),id=String(b.id||'');if(!symFormat.test(symbol)||!['buy','sell'].includes(side)||!Number.isInteger(qty)||qty<1||qty>10000||!Number.isSafeInteger(price)||price<1||price>1e10||!Number.isSafeInteger(qty*price)||!/^[a-f0-9-]{36}$/.test(id))err('Invalid order');
 const same=o=>o&&o.broker===actor.id&&o.student===student.id&&o.symbol===symbol&&o.qty===qty&&o.side===side&&o.price===price;
 let existing=await one(db,'SELECT *,submitted_at AS created_at FROM clearing_orders WHERE id=?',id);if(existing){if(!same(existing))err('Order reference already used',409);return json({order:existing,portfolio:await portfolio(db,student.id)})}
 const cfg=await one(db,'SELECT * FROM config WHERE id=1');
 const maxBuy=Number(cfg?.max_buy_per_share||0),maxSell=Number(cfg?.max_sell_per_order||0);
 if(side==='buy'&&maxBuy>0){
  const held=Number((await one(db,'SELECT COALESCE(qty,0) n FROM holdings WHERE student=? AND symbol=?',student.id,symbol))?.n||0);
  const pend=Number((await one(db,"SELECT COALESCE(SUM(qty),0) n FROM clearing_orders WHERE student=? AND symbol=? AND side='buy' AND status='pending'",student.id,symbol))?.n||0);
  const openL=Number((await one(db,"SELECT COALESCE(SUM(remaining_qty),0) n FROM limit_orders WHERE account_id=? AND symbol=? AND side='buy' AND status IN('open','partial')",student.id,symbol))?.n||0);
  if(held+pend+openL+qty>maxBuy)err(`Per-person limit: maximum ${maxBuy} shares of ${symbol} allowed (currently holding/pending: ${held+pend+openL})`,409);
 }
 if(side==='sell'&&maxSell>0&&qty>maxSell)err(`Per-person sell limit: maximum ${maxSell} shares of ${symbol} per order`,409);
 try{await run(db,'INSERT INTO clearing_orders(id,student,broker,symbol,side,qty,price,total,submitted_at) VALUES(?,?,?,?,?,?,?,?,?)',id,student.id,actor.id,symbol,side,qty,price,qty*price,now())}catch(e){const repeat=await one(db,'SELECT *,submitted_at AS created_at FROM clearing_orders WHERE id=?',id);if(!repeat)clearingError(e);if(!same(repeat))err('Order reference already used',409)}
 return json({order:await one(db,'SELECT *,submitted_at AS created_at FROM clearing_orders WHERE id=?',id),portfolio:await portfolio(db,student.id)})}
 if(path==='clearing/data'&&method==='GET'){requireRole(actor,'clearing','admin');const base=await clearingData(db);const cfg=await one(db,'SELECT auto_settlement FROM config WHERE id=1');const matches=await all(db,"SELECT mt.*,bs.name buyer_name,ss.name seller_name,a.name decider_name FROM matched_trades mt JOIN accounts bs ON bs.id=mt.buyer_id JOIN accounts ss ON ss.id=mt.seller_id LEFT JOIN accounts a ON a.id=mt.decided_by ORDER BY CASE mt.settlement_status WHEN 'pending_clearing' THEN 0 ELSE 1 END,mt.created_at DESC LIMIT 500");return json({...base,auto_settlement:!!cfg?.auto_settlement,matches})}
 if(path==='limit-order'&&method==='POST'){
  requireRole(actor,'broker');
  const student=await one(db,"SELECT id,name,password,balance,active FROM accounts WHERE id=? AND role='student' AND active=1",String(b.student||'').trim().toUpperCase());
  const pass=String(b.password||'');
  if(!student||!pass||!equal(await passwordHash(pass,student.password.split(':')[0]),student.password))err('Verify student ID and password first',403);
  const sym=String(b.symbol||'').trim().toUpperCase(),side=String(b.side||'').toLowerCase(),qty=Number(b.qty),limitPrice=Number(b.limit_price);
  if(!symFormat.test(sym)||!['buy','sell'].includes(side)||!Number.isInteger(qty)||qty<1||qty>10000||!Number.isSafeInteger(limitPrice)||limitPrice<100)err('Enter a valid symbol, side, quantity, and limit price');
  const cfg=await one(db,'SELECT * FROM config WHERE id=1');
  if(marketStatus(cfg)!=='open')err('Market is not open',409);
  if(qty>cfg.max_order)err('Order limit exceeded',409);
  const maxBuy=Number(cfg.max_buy_per_share||0),maxSell=Number(cfg.max_sell_per_order||0);
  if(side==='buy'&&maxBuy>0){
   const held=Number((await one(db,'SELECT COALESCE(qty,0) n FROM holdings WHERE student=? AND symbol=?',student.id,sym))?.n||0);
   const pend=Number((await one(db,"SELECT COALESCE(SUM(qty),0) n FROM clearing_orders WHERE student=? AND symbol=? AND side='buy' AND status='pending'",student.id,sym))?.n||0);
   const openL=Number((await one(db,"SELECT COALESCE(SUM(remaining_qty),0) n FROM limit_orders WHERE account_id=? AND symbol=? AND side='buy' AND status IN('open','partial')",student.id,sym))?.n||0);
   if(held+pend+openL+qty>maxBuy)err(`Per-person limit: maximum ${maxBuy} shares of ${sym} allowed (currently holding/pending: ${held+pend+openL})`,409);
  }
  if(side==='sell'&&maxSell>0&&qty>maxSell)err(`Per-person sell limit: maximum ${maxSell} shares of ${sym} per order`,409);
  const share=await one(db,'SELECT * FROM shares WHERE symbol=?',sym);
  if(!share||!share.active||share.halted)err('Share is suspended or temporarily halted',409);
  const band=circuitBand(share.previous||share.price,cfg.max_change||10);
  if(limitPrice<band.low||limitPrice>band.high)err(`Limit price must be within ±${cfg.max_change||10}% circuit band (₹${(band.low/100).toFixed(2)} – ₹${(band.high/100).toFixed(2)})`,409);
  const needCash=side==='buy'?qty*limitPrice:0;
  if(side==='buy'){
   const resCash=(await one(db,"SELECT COALESCE(SUM(reserved_cash),0) n FROM limit_orders WHERE account_id=? AND side='buy' AND status IN('open','partial')",student.id)).n;
   const pendBuy=(await one(db,"SELECT COALESCE(SUM(total),0) n FROM clearing_orders WHERE student=? AND side='buy' AND status='pending'",student.id)).n;
   if(Number(student.balance)-Number(resCash)-Number(pendBuy)<needCash)err('Insufficient available balance for limit order',409);
  }else{
   const held=Number((await one(db,'SELECT COALESCE(qty,0) n FROM holdings WHERE student=? AND symbol=?',student.id,sym))?.n||0);
   const resQty=Number((await one(db,"SELECT COALESCE(SUM(reserved_qty),0) n FROM limit_orders WHERE account_id=? AND symbol=? AND side='sell' AND status IN('open','partial')",student.id,sym))?.n||0);
   const pendSell=Number((await one(db,"SELECT COALESCE(SUM(qty),0) n FROM clearing_orders WHERE student=? AND symbol=? AND side='sell' AND status='pending'",student.id,sym))?.n||0);
   if(held-resQty-pendSell<qty)err('Insufficient available shares for sell limit order',409);
  }
  // Run atomic price-time priority matching with row locking (SELECT ... FOR UPDATE)
  const runMatch=async(tx)=>{
   const orderId=uuid(),t=now();
   await tx.prepare('INSERT INTO limit_orders(id,account_id,broker_id,symbol,side,limit_price,qty,filled_qty,remaining_qty,status,reserved_cash,reserved_qty,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,?,?,?,?,?,?)').bind(orderId,student.id,actor.id,sym,side,limitPrice,qty,qty,'open',needCash,side==='sell'?qty:0,t,t).run();
   await audit(tx,actor.id,'Limit order placed',orderId,`${side} ${qty} ${sym} @ ${limitPrice}`).run();
   const forUpd=tx.isPostgres?' FOR UPDATE':'';
   const opposite=side==='buy'
    ? (await tx.prepare(`SELECT * FROM limit_orders WHERE symbol=? AND side='sell' AND status IN('open','partial') AND account_id!=? AND limit_price<=? ORDER BY limit_price ASC, seq ASC LIMIT 50${forUpd}`).bind(sym,student.id,limitPrice).all()).results||[]
    : (await tx.prepare(`SELECT * FROM limit_orders WHERE symbol=? AND side='buy' AND status IN('open','partial') AND account_id!=? AND limit_price>=? ORDER BY limit_price DESC, seq ASC LIMIT 50${forUpd}`).bind(sym,student.id,limitPrice).all()).results||[];
   let rem=qty,matches=[];
   const autoSettle=!!cfg.auto_settlement;
   for(const rest of opposite){
    if(rem<=0)break;
    const fillQty=Math.min(rem,Number(rest.remaining_qty));
    if(fillQty<=0)continue;
    const execPrice=Number(rest.limit_price);
    const total=fillQty*execPrice;
    const buyOrd=side==='buy'?{id:orderId,account_id:student.id}:{id:rest.id,account_id:rest.account_id};
    const sellOrd=side==='sell'?{id:orderId,account_id:student.id}:{id:rest.id,account_id:rest.account_id};
    const tradeId='TRD-'+uuid().slice(0,8).toUpperCase();
    const settleId=autoSettle?'STL-'+uuid().slice(0,8).toUpperCase():null;
    const nextRestRem=Number(rest.remaining_qty)-fillQty,nextRestFilled=Number(rest.filled_qty)+fillQty,nextRestStatus=nextRestRem===0?'filled':'partial';
    rem-=fillQty;
    const nextIncRem=rem,nextIncFilled=qty-rem,nextIncStatus=rem===0?'filled':'partial';
    await tx.prepare('INSERT INTO matched_trades(id,symbol,buy_order_id,sell_order_id,buyer_id,seller_id,qty,price,total,settlement_status,settlement_id,settled_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(tradeId,sym,buyOrd.id,sellOrd.id,buyOrd.account_id,sellOrd.account_id,fillQty,execPrice,total,autoSettle?'settled':'pending_clearing',settleId,autoSettle?t:null,t).run();
    await tx.prepare('UPDATE limit_orders SET filled_qty=?,remaining_qty=?,status=?,updated_at=? WHERE id=?').bind(nextRestFilled,nextRestRem,nextRestStatus,t,rest.id).run();
    await tx.prepare('UPDATE limit_orders SET filled_qty=?,remaining_qty=?,status=?,updated_at=? WHERE id=?').bind(nextIncFilled,nextIncRem,nextIncStatus,t,orderId).run();
    await tx.prepare('UPDATE shares SET ltp=?,updated_at=? WHERE symbol=?').bind(execPrice,t,sym).run();
    await audit(tx,'MATCH_ENGINE','Trade matched',tradeId,`${sym} ${fillQty} @ ${execPrice} (resting ${rest.id.slice(0,8)})${autoSettle?' · auto-settled':''}`).run();
    if(autoSettle){
     const sellHold=await tx.prepare('SELECT qty,cost FROM holdings WHERE student=? AND symbol=?').bind(sellOrd.account_id,sym).first();
     const newSellCost=Number(sellHold?.qty||0)<=fillQty?0:Math.round(Number(sellHold.cost)*(Number(sellHold.qty)-fillQty)/Number(sellHold.qty));
     await tx.prepare('UPDATE accounts SET balance=balance-?,updated_at=? WHERE id=?').bind(total,t,buyOrd.account_id).run();
     await tx.prepare('UPDATE accounts SET balance=balance+?,updated_at=? WHERE id=?').bind(total,t,sellOrd.account_id).run();
     await tx.prepare('UPDATE holdings SET qty=qty-?,cost=? WHERE student=? AND symbol=?').bind(fillQty,newSellCost,sellOrd.account_id,sym).run();
     await tx.prepare('INSERT INTO holdings(student,symbol,qty,cost) VALUES(?,?,?,?) ON CONFLICT(student,symbol) DO UPDATE SET qty=holdings.qty+?,cost=holdings.cost+?').bind(buyOrd.account_id,sym,fillQty,total,fillQty,total).run();
     await tx.prepare('UPDATE limit_orders SET reserved_cash=GREATEST(0,reserved_cash-?) WHERE id=?').bind(total,buyOrd.id).run();
     await tx.prepare('UPDATE limit_orders SET reserved_qty=GREATEST(0,reserved_qty-?) WHERE id=?').bind(fillQty,sellOrd.id).run();
     await audit(tx,'AUTO_CLEARING','Match auto-settled',settleId,`${sym} ${fillQty} @ ${execPrice} | ${buyOrd.account_id} ← ${sellOrd.account_id}`).run();
    }
    matches.push({id:tradeId,qty:fillQty,price:execPrice,total,settlement_id:settleId,settlement_status:autoSettle?'settled':'pending_clearing'});
   }
   return {order_id:orderId,remaining_qty:rem,matches};
  };
  const out=db.withTransaction?await db.withTransaction(runMatch):await runMatch(db);
  return json({...out,portfolio:await portfolio(db,student.id)});
 }
 if(path==='clearing/settle-match'&&method==='POST'){
  requireRole(actor,'clearing','admin');
  const tradeId=String(b.id||'').trim(),decision=String(b.decision||'');
  if(!['settle','reverse'].includes(decision))err('Invalid settlement action');
  const mt=await one(db,'SELECT * FROM matched_trades WHERE id=?',tradeId);
  if(!mt)err('Matched trade not found',404);
  if(decision==='settle'){
   if(mt.settlement_status!=='pending_clearing')err('Trade is not pending settlement',409);
   const buyer=await one(db,'SELECT balance FROM accounts WHERE id=?',mt.buyer_id);
   const sellHold=await one(db,'SELECT qty,cost FROM holdings WHERE student=? AND symbol=?',mt.seller_id,mt.symbol);
   if(!buyer||Number(buyer.balance)<Number(mt.total))err('Buyer has insufficient balance to settle',409);
   if(!sellHold||Number(sellHold.qty)<Number(mt.qty))err('Seller has insufficient shares to settle',409);
   const settlementId='STL-'+uuid().slice(0,8).toUpperCase(),t=now();
   const total=Number(mt.total),qty=Number(mt.qty);
   const newSellCost=Number(sellHold.qty)===qty?0:Math.round(Number(sellHold.cost)*(Number(sellHold.qty)-qty)/Number(sellHold.qty));
   await db.batch([
    q(db,'UPDATE accounts SET balance=balance-?,updated_at=? WHERE id=?',total,t,mt.buyer_id),
    q(db,'UPDATE accounts SET balance=balance+?,updated_at=? WHERE id=?',total,t,mt.seller_id),
    q(db,'UPDATE holdings SET qty=qty-?,cost=? WHERE student=? AND symbol=?',qty,newSellCost,mt.seller_id,mt.symbol),
    q(db,'INSERT INTO holdings(student,symbol,qty,cost) VALUES(?,?,?,?) ON CONFLICT(student,symbol) DO UPDATE SET qty=holdings.qty+?,cost=holdings.cost+?',mt.buyer_id,mt.symbol,qty,total,qty,total),
    q(db,'UPDATE limit_orders SET reserved_cash=GREATEST(0,reserved_cash-?) WHERE id=?',total,mt.buy_order_id),
    q(db,'UPDATE limit_orders SET reserved_qty=GREATEST(0,reserved_qty-?) WHERE id=?',qty,mt.sell_order_id),
    q(db,"UPDATE matched_trades SET settlement_status='settled',settlement_id=?,decided_by=?,settled_at=? WHERE id=? AND settlement_status='pending_clearing'",settlementId,actor.id,t,tradeId),
    audit(db,actor.id,'Match settled',settlementId,`${mt.symbol} ${qty} @ ${mt.price} | ${mt.buyer_id} ← ${mt.seller_id}`)
   ]);
   return json({ok:true,settlement_id:settlementId});
  }
  const reason=String(b.reason||'').trim();
  if(reason.length<3)err('Enter a reversal reason (3+ characters)');
  const revId='REV-'+uuid().slice(0,8).toUpperCase(),t=now();
  await db.batch([
   q(db,'INSERT INTO ledger_reversals(id,trade_id,reason,actor,created_at) VALUES(?,?,?,?,?)',revId,tradeId,reason,actor.id,t),
   q(db,"UPDATE matched_trades SET settlement_status='reversed',decided_by=?,settled_at=? WHERE id=?",actor.id,t,tradeId),
   audit(db,actor.id,'Trade reversed',tradeId,reason)
  ]);
  return json({ok:true,reversal_id:revId});
 }
 if(path==='clearing/decide'&&method==='POST'){requireRole(actor,'clearing','admin');const id=String(b.id||''),decision=String(b.decision||''),reason=decision==='reject'?String(b.reason||'').trim():null;if(!['approve','reject'].includes(decision)||!/^[-a-f0-9]{36}$/.test(id)||decision==='reject'&&!validText(reason,3,240))err('Select a valid order and provide a rejection reason when required');const order=await one(db,'SELECT * FROM clearing_orders WHERE id=?',id);if(!order)err('Order not found',404);if(order.status!=='pending')err('Order has already been decided',409);try{const r=await run(db,"UPDATE clearing_orders SET status=?,decided_at=?,decided_by=?,reason=? WHERE id=? AND status='pending'",decision==='approve'?'settled':'rejected',now(),actor.id,reason,id);if(!r.meta.changes)err('Order has already been decided',409)}catch(e){if(e.status)throw e;clearingError(e)}return json({order:await one(db,'SELECT *,submitted_at AS created_at FROM clearing_orders WHERE id=?',id)})}
 if(path.startsWith('admin/')){if(['admin/pricing-engine/preview','admin/pricing-engine/apply','admin/pricing-engine/element','admin/share-halt'].includes(path))requireRole(actor,'admin','pricing');else requireRole(actor,'admin');const config=await one(db,'SELECT * FROM config WHERE id=1');if(path==='admin/data'&&method==='GET')return json(await adminData(db));if(path==='admin/launch'&&method==='GET')return json(await launchReadiness(db));if(path==='admin/export'&&method==='GET')return json(await exportRecords(db));if(method!=='POST')err('Not found',404);
 if(path==='admin/launch'){
 if(config.launch_at)err('Campus session has already been initialized',409);
 if(b.confirmation!=='LAUNCH CCX'||!validText(b.password,1,128)||!equal(await passwordHash(b.password,actor.password.split(':')[0]),actor.password))err('Confirm launch with the current administrator password and LAUNCH CCX',403);
 const price=Number(b.price);if(!Number.isSafeInteger(price)||price<100||price>1000000000)err('Opening valuation must be between 1 and 10,000,000 CC');
 const check=await launchReadiness(db);if(!check.ready)err('Complete every launch requirement before continuing',409);
 try{const r=await run(db,"UPDATE config SET demo_login=0,market='closed',launch_at=?,launch_price=?,launch_by=? WHERE id=1 AND launch_at IS NULL",now(),price,actor.id);if(!r.meta.changes)err('Campus session has already been initialized',409)}catch(e){if(e.status)throw e;clearingError(e)}
 return json({ok:true,launch:await launchReadiness(db)});
 }
 if(path==='admin/price'){let symbol=String(b.symbol),pct=Number(b.percent);if(!symFormat.test(symbol)||!Number.isFinite(pct)||pct===0||Math.abs(pct)>config.max_change||!validText(b.reason,3,240))err('Enter a reason and an adjustment within the permitted limit');let s=await one(db,'SELECT * FROM shares WHERE symbol=?',symbol);if(!s)err('Share not found',404);if(Number(b.expected)!==s.price)err('Price has changed. Refresh and review',409);const p=Math.max(1,Math.round(s.price*(1+pct/100))),sameDay=istDay(s.updated_at)===istDay(now()),base=sameDay?s.previous:s.price;if(Math.abs((p-base)*100/base)>config.max_change+.000001)err('Daily price change limit would be exceeded',409);const t=now();const result=await db.batch([q(db,'UPDATE shares SET price=?,previous=?,opening=?,high=?,low=?,updated_at=? WHERE symbol=? AND price=?',p,base,sameDay?s.opening:base,Math.max(p,sameDay?s.high:base),Math.min(p,sameDay?s.low:base),t,symbol,s.price),q(db,'INSERT INTO price_history(symbol,price,reason,actor,created_at) SELECT ?,?,?,?,? WHERE changes()=1',symbol,p,b.reason.trim(),actor.id,t),q(db,'INSERT INTO audit(actor,action,object,details,created_at) SELECT ?,?,?,?,? WHERE changes()=1',actor.id,'Share price adjusted',symbol,`${s.price} → ${p}: ${b.reason.trim()}`,t),q(db,'INSERT INTO signals(id,title,category,symbol,impact,body,published,created_at,updated_at) SELECT ?,?,?,?,?,?,1,?,? WHERE changes()=1',uuid(),`${symbol} — Price adjustment`,'Price update',symbol,`${pct>0?'+':''}${pct.toFixed(2)}%`,b.reason.trim(),t,t)]);if(!result[0].meta.changes)err('Price has changed. Refresh and review',409);return json({ok:true})}
 if(path==='admin/pricing-engine/element'&&method==='POST'){
  const element=String(b.element||'').trim();
  const allowed=['morning_bliss','academic','overall','attendance','competitions','discipline','achievements'];
  if(!allowed.includes(element))err('Invalid performance element');
  const score=Number(b.score);
  const minScore=element==='discipline'?-100:0;
  if(!Number.isFinite(score)||score<minScore||score>100)err(`Score must be between ${minScore} and 100`);
  const note=String(b.note||'').trim();
  if(note.length<2)err('Enter a note for this update');
  const symbols=Array.isArray(b.symbols)?[...new Set(b.symbols.map(x=>String(x).trim().toUpperCase()).filter(x=>symFormat.test(x)))]:[];
  if(!symbols.length)err('Select at least one class/share');
  const cfg=await one(db,'SELECT * FROM config WHERE id=1');
  const period=String(b.effective_period||istDay(now())).trim().slice(0,40);
  const batchId=uuid(),t=now(),applied=[];
  for(const sym of symbols){
   const share=await one(db,'SELECT * FROM shares WHERE symbol=?',sym);
   if(!share)continue;
   const latest=await one(db,'SELECT scores FROM cpi_valuations WHERE symbol=? ORDER BY id DESC LIMIT 1',sym);
   let baseScores={morning_bliss:75,academic:75,overall:75,attendance:75,competitions:75,discipline:75,achievements:75};
   if(latest?.scores&&typeof latest.scores==='object'){
    for(const k of allowed){if(latest.scores[k]!==undefined&&latest.scores[k]!==null)baseScores[k]=Number(latest.scores[k])}
   }
   baseScores[element]=Math.round(score*100)/100;
   const depth=await one(db,"SELECT COALESCE(SUM(CASE WHEN side='buy' THEN remaining_qty ELSE 0 END),0) buy_qty,COALESCE(SUM(CASE WHEN side='sell' THEN remaining_qty ELSE 0 END),0) sell_qty FROM limit_orders WHERE symbol=? AND status IN('open','partial')",sym);
   const v=computeValuation({share,scores:baseScores,buyQty:depth?.buy_qty||0,sellQty:depth?.sell_qty||0,sentimentScore:0,eventCategory:'none',skipCpiChange:false,pctLimit:cfg.max_change||10});
   const sameDay=istDay(share.updated_at)===istDay(t),base=sameDay?share.previous:share.price;
   const stmts=[
    q(db,'UPDATE shares SET cpi=?,prev_cpi=?,rating=?,reference_price=?,price=?,previous=?,opening=?,high=?,low=?,formula_version=?,updated_at=? WHERE symbol=?',v.new_cpi,v.prev_cpi,v.rating,v.new_fv,v.new_fv,base,sameDay?share.opening:base,Math.max(v.new_fv,sameDay?share.high:base),Math.min(v.new_fv,sameDay?share.low:base),FORMULA_VERSION,t,sym),
    q(db,'INSERT INTO cpi_valuations(symbol,effective_period,scores,weights,prev_cpi,new_cpi,rating,fr_pct,ds_ratio,ds_pct,sentiment_score,ms_pct,event_category,ce_pct,total_return_pct,prev_fv,new_fv,reason,formula_version,batch_id,actor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',sym,period,JSON.stringify(v.scores),JSON.stringify(v.weights),v.prev_cpi,v.new_cpi,v.rating,v.fr_pct,v.ds_ratio,v.ds_pct,0,0,'none',0,v.total_return_pct,v.prev_fv,v.new_fv,`${element}: ${score} — ${note}`,FORMULA_VERSION,batchId,actor.id,t),
    q(db,'INSERT INTO price_history(symbol,price,reason,actor,created_at) VALUES(?,?,?,?,?)',sym,v.new_fv,`${element.replace('_',' ')} (${score}) · ${note}`,actor.id,t),
    audit(db,actor.id,'CPI element updated',sym,`${element}=${score} | CPI ${v.new_cpi.toFixed(2)} (${v.rating}) | ${note}`)
   ];
   if(b.publish_signal){
    stmts.push(q(db,'INSERT INTO signals(id,title,category,symbol,impact,body,published,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)',uuid(),`${sym} — ${element.replace('_',' ')} (${score}/100)`,'Price update',sym,`${v.total_return_pct>=0?'+':''}${v.total_return_pct.toFixed(2)}%`,note,t,t));
   }
   await db.batch(stmts);
   applied.push(v);
  }
  return json({ok:true,batch_id:batchId,applied});
 }
 if(path==='admin/pricing-engine/preview'&&method==='POST'){
  const symbols=Array.isArray(b.symbols)?b.symbols.map(x=>String(x).trim().toUpperCase()).filter(x=>symFormat.test(x)):[];
  if(!symbols.length)err('Select at least one share');
  const cfg=await one(db,'SELECT * FROM config WHERE id=1');
  const results=[];
  for(const sym of symbols){
   const share=await one(db,'SELECT * FROM shares WHERE symbol=?',sym);
   if(!share)continue;
   const depth=await one(db,"SELECT COALESCE(SUM(CASE WHEN side='buy' THEN remaining_qty ELSE 0 END),0) buy_qty,COALESCE(SUM(CASE WHEN side='sell' THEN remaining_qty ELSE 0 END),0) sell_qty FROM limit_orders WHERE symbol=? AND status IN('open','partial')",sym);
   results.push(computeValuation({share,scores:b.scores,buyQty:depth?.buy_qty||0,sellQty:depth?.sell_qty||0,dsOverride:b.ds_override??null,sentimentScore:Number(b.sentiment_score||0),eventCategory:b.event_category||'none',skipCpiChange:!!b.skip_cpi_change,pctLimit:cfg.max_change||10}));
  }
  return json({results});
 }
 if(path==='admin/pricing-engine/apply'&&method==='POST'){
  const symbols=Array.isArray(b.symbols)?[...new Set(b.symbols.map(x=>String(x).trim().toUpperCase()).filter(x=>symFormat.test(x)))]:[];
  if(!symbols.length)err('Select at least one share');
  const reason=String(b.reason||'').trim();
  if(reason.length<3)err('Enter a reason for this valuation update');
  const period=String(b.effective_period||istDay(now())).trim().slice(0,40);
  const cfg=await one(db,'SELECT * FROM config WHERE id=1');
  const batchId=uuid(),t=now(),applied=[];
  for(const sym of symbols){
   const share=await one(db,'SELECT * FROM shares WHERE symbol=?',sym);
   if(!share)continue;
   const depth=await one(db,"SELECT COALESCE(SUM(CASE WHEN side='buy' THEN remaining_qty ELSE 0 END),0) buy_qty,COALESCE(SUM(CASE WHEN side='sell' THEN remaining_qty ELSE 0 END),0) sell_qty FROM limit_orders WHERE symbol=? AND status IN('open','partial')",sym);
   const v=computeValuation({share,scores:b.scores,buyQty:depth?.buy_qty||0,sellQty:depth?.sell_qty||0,dsOverride:b.ds_override??null,sentimentScore:Number(b.sentiment_score||0),eventCategory:b.event_category||'none',skipCpiChange:!!b.skip_cpi_change,pctLimit:cfg.max_change||10});
   const sameDay=istDay(share.updated_at)===istDay(t),base=sameDay?share.previous:share.price;
   const stmts=[
    q(db,'UPDATE shares SET cpi=?,prev_cpi=?,rating=?,reference_price=?,price=?,previous=?,opening=?,high=?,low=?,formula_version=?,updated_at=? WHERE symbol=?',v.new_cpi,v.prev_cpi,v.rating,v.new_fv,v.new_fv,base,sameDay?share.opening:base,Math.max(v.new_fv,sameDay?share.high:base),Math.min(v.new_fv,sameDay?share.low:base),FORMULA_VERSION,t,sym),
    q(db,'INSERT INTO cpi_valuations(symbol,effective_period,scores,weights,prev_cpi,new_cpi,rating,fr_pct,ds_ratio,ds_pct,sentiment_score,ms_pct,event_category,ce_pct,total_return_pct,prev_fv,new_fv,reason,formula_version,batch_id,actor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',sym,period,JSON.stringify(v.scores||{}),JSON.stringify(v.weights),v.prev_cpi,v.new_cpi,v.rating,v.fr_pct,v.ds_ratio,v.ds_pct,v.sentiment_score,v.ms_pct,v.event_category,v.ce_pct,v.total_return_pct,v.prev_fv,v.new_fv,reason,FORMULA_VERSION,batchId,actor.id,t),
    q(db,'INSERT INTO price_history(symbol,price,reason,actor,created_at) VALUES(?,?,?,?,?)',sym,v.new_fv,`CPI ${v.new_cpi.toFixed(2)} (${v.rating}) · ${reason}`,actor.id,t),
    audit(db,actor.id,'CPI valuation published',sym,`CPI ${v.new_cpi.toFixed(2)} (${v.rating}) | ${v.total_return_pct>=0?'+':''}${v.total_return_pct}% | ${v.prev_fv} → ${v.new_fv}`)
   ];
   if(b.publish_signal){
    stmts.push(q(db,'INSERT INTO signals(id,title,category,symbol,impact,body,published,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)',uuid(),`${sym} — CPI ${v.new_cpi.toFixed(2)} (${v.rating})`,'Price update',sym,`${v.total_return_pct>=0?'+':''}${v.total_return_pct.toFixed(2)}%`,reason,t,t));
   }
   await db.batch(stmts);
   applied.push(v);
  }
  return json({ok:true,batch_id:batchId,applied});
 }
 if(path==='admin/share-halt'&&method==='POST'){
  const symbols=Array.isArray(b.symbols)?b.symbols.map(x=>String(x).trim().toUpperCase()).filter(x=>symFormat.test(x)):[String(b.symbol||'').trim().toUpperCase()].filter(x=>symFormat.test(x));
  if(!symbols.length||typeof b.halted!=='boolean')err('Select share(s) and halt status');
  const stmts=[];
  for(const sym of symbols){
   stmts.push(q(db,'UPDATE shares SET halted=?,updated_at=? WHERE symbol=?',b.halted?1:0,now(),sym));
   stmts.push(audit(db,actor.id,b.halted?'Share halted':'Share resumed',sym));
  }
  await db.batch(stmts);
  return json({ok:true});
 }
 if(path==='admin/share-status'){const sym=String(b.symbol||'').trim().toUpperCase();if(!symFormat.test(sym)||typeof b.active!=='boolean')err('Invalid share');await db.batch([q(db,'UPDATE shares SET active=? WHERE symbol=?',b.active?1:0,sym),audit(db,actor.id,b.active?'Share activated':'Share suspended',sym)]);return json({ok:true})}
 if(path==='admin/share-create'){const sym=String(b.symbol||'').trim().toUpperCase(),name=String(b.name||'').trim(),cls=b.class===''||b.class===null||b.class===undefined?null:Number(b.class),price=Number(b.price);if(!symFormat.test(sym))err('Symbol must be 2–16 letters, numbers, _ or -');if(!validText(name,2,60))err('Enter a share name (2–60 characters)');if(cls!==null&&(!Number.isInteger(cls)||cls<1||cls>999))err('Class/group must be a number between 1 and 999');if(!Number.isSafeInteger(price)||price<100||price>1000000000)err('Opening price must be between 1 and 10,000,000 CC');if(await one(db,'SELECT symbol FROM shares WHERE symbol=?',sym))err('A share with that symbol already exists',409);const t=now();await db.batch([q(db,'INSERT INTO shares(symbol,name,class,price,previous,opening,high,low,active,updated_at) VALUES(?,?,?,?,?,?,?,?,1,?)',sym,name,cls,price,price,price,price,price,t),q(db,'INSERT INTO price_history(symbol,price,reason,actor,created_at) VALUES(?,?,?,?,?)',sym,price,'Initial listing',actor.id,t),audit(db,actor.id,'Share created',sym,`${name} @ ${price}`)]);return json({ok:true,symbol:sym})}
 if(path==='admin/share-edit'){const sym=String(b.symbol||'').trim().toUpperCase(),name=String(b.name||'').trim(),cls=b.class===''||b.class===null||b.class===undefined?null:Number(b.class),price=b.price===undefined||b.price===null||b.price===''?null:Number(b.price);if(!symFormat.test(sym))err('Invalid share symbol');if(!validText(name,2,60))err('Enter a share name (2–60 characters)');if(cls!==null&&(!Number.isInteger(cls)||cls<1||cls>999))err('Class/group must be a number between 1 and 999');const existing=await one(db,'SELECT * FROM shares WHERE symbol=?',sym);if(!existing)err('Share not found',404);if(price!==null&&(!Number.isSafeInteger(price)||price<100||price>1000000000))err('Price must be between 1 and 10,000,000 CC');const t=now();const nextPrice=price!==null?price:existing.price;const batch=[q(db,'UPDATE shares SET name=?,class=?,price=?,high=GREATEST(high,?),low=LEAST(low,?),updated_at=? WHERE symbol=?',name,cls,nextPrice,nextPrice,nextPrice,t,sym),audit(db,actor.id,'Share updated',sym,`${name}${price!==null&&price!==existing.price?` | price ${existing.price} → ${nextPrice}`:''}`)];if(price!==null&&price!==existing.price)batch.push(q(db,'INSERT INTO price_history(symbol,price,reason,actor,created_at) VALUES(?,?,?,?,?)',sym,nextPrice,String(b.reason||'Admin price update').trim().slice(0,240),actor.id,t));await db.batch(batch);return json({ok:true})}
 if(path==='admin/market'){if(!['open','paused','closed'].includes(b.status))err('Invalid market status');if(b.status==='open'&&!config.launch_at&&!config.demo_login)err('Initialize the campus session in Launch Centre before opening the market',409);await db.batch([q(db,'UPDATE config SET market=? WHERE id=1',b.status),audit(db,actor.id,'Market status changed','CCX',b.status)]);return json({ok:true})}
 if(path==='admin/account'){const id=await addAccount(db,b,actor,config);return json({id})}
 if(path==='admin/import'){if(!Array.isArray(b.rows)||b.rows.length<1||b.rows.length>100)err('Import 1–100 student records at a time');let ids=[],failed=[];for(let row of b.rows){try{ids.push(await addAccount(db,{...row,role:'student',trial:b.trial===true},actor,config))}catch(e){failed.push({id:row.id,error:e.status?e.message:'Could not import'})}}return json({ids,failed})}
 if(path==='admin/account-status'){const a=await one(db,'SELECT * FROM accounts WHERE id=?',String(b.id||''));if(!a||a.role==='admin'||typeof b.active!=='boolean')err('Invalid account');if(b.active&&!config.demo_login&&await one(db,'SELECT id FROM ccx_trial_accounts WHERE id=?',a.id))err('Trial accounts are disabled',409);await db.batch([q(db,'UPDATE accounts SET active=?,updated_at=? WHERE id=?',b.active?1:0,now(),a.id),q(db,'DELETE FROM sessions WHERE user=?',a.id),audit(db,actor.id,b.active?'Account activated':'Account suspended',a.id)]);return json({ok:true})}
 if(path==='admin/reset-password'){const a=await one(db,'SELECT * FROM accounts WHERE id=?',String(b.id||'').trim().toUpperCase());if(!a||a.role==='admin'||!strongPassword(b.password))err('Enter a valid password');await db.batch([q(db,"UPDATE accounts SET password=?,mock=CASE WHEN role='admin' THEN 0 ELSE mock END,updated_at=? WHERE id=?",await passwordHash(b.password),now(),a.id),q(db,'DELETE FROM sessions WHERE user=?',a.id),audit(db,actor.id,'Password reset',a.id)]);return json({ok:true})}
 if(path==='admin/account-id'){const oldId=String(b.oldId||'').trim().toUpperCase(),newId=String(b.newId||'').trim().toUpperCase();if(!idFormat.test(newId))err('Enter a valid ID (2–32 letters, numbers, _ or -)');if(oldId===newId)err('New ID must be different');const a=await one(db,'SELECT * FROM accounts WHERE id=?',oldId);if(!a)err('Account not found',404);if(a.role==='admin')err('Admin ID cannot be renamed here',403);if(await one(db,'SELECT id FROM accounts WHERE id=?',newId))err('That ID is already registered',409);const refs=await one(db,'SELECT COUNT(*) n FROM clearing_orders WHERE student=? OR broker=? OR decided_by=?',oldId,oldId,oldId);if(refs.n>0)err('Cannot rename ID with existing clearing orders; delete or settle/archive first',409);const t=now();await db.batch([q(db,'UPDATE accounts SET alias=NULL WHERE id=?',oldId),q(db,'INSERT INTO accounts(id,name,alias,role,clearing_access,class,password,active,mock,balance,initial_credit,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',newId,a.name,a.alias,a.role,a.clearing_access,a.class,a.password,a.active,a.mock,a.balance,a.initial_credit,a.created_at,t),q(db,'UPDATE sessions SET user=? WHERE user=?',newId,oldId),q(db,'UPDATE holdings SET student=? WHERE student=?',newId,oldId),q(db,'UPDATE trades SET student=? WHERE student=?',newId,oldId),q(db,'UPDATE trades SET broker=? WHERE broker=?',newId,oldId),q(db,'UPDATE credits SET student=? WHERE student=?',newId,oldId),q(db,'UPDATE credits SET actor=? WHERE actor=?',newId,oldId),q(db,'UPDATE config SET launch_by=? WHERE launch_by=?',newId,oldId),q(db,'DELETE FROM accounts WHERE id=?',oldId),audit(db,actor.id,'Account ID changed',newId,oldId+' → '+newId)]);return json({ok:true,id:newId})}
 if(path==='admin/account-delete'){const id=String(b.id||'').trim().toUpperCase();const a=await one(db,'SELECT * FROM accounts WHERE id=?',id);if(!a)err('Account not found',404);if(a.role==='admin')err('Admin account cannot be deleted',403);if(a.id===actor.id)err('You cannot delete your own account',403);await db.batch([q(db,'DELETE FROM sessions WHERE user=?',id),q(db,'DELETE FROM credits WHERE student=? OR actor=?',id,id),q(db,'DELETE FROM holdings WHERE student=?',id),q(db,'DELETE FROM trades WHERE student=? OR broker=?',id,id),q(db,'UPDATE clearing_orders SET decided_by=NULL WHERE decided_by=? AND status=\'pending\'',id),q(db,'DELETE FROM clearing_orders WHERE student=? OR broker=? OR decided_by=?',id,id,id),q(db,'UPDATE config SET launch_by=NULL WHERE launch_by=?',id),q(db,'DELETE FROM accounts WHERE id=?',id),audit(db,actor.id,'Account deleted',id,a.name+' ('+roleFor(a)+')')]);return json({ok:true})}
 if(path==='admin/share-delete'){const sym=String(b.symbol||'').trim().toUpperCase();if(!symFormat.test(sym))err('Invalid share symbol');const s=await one(db,'SELECT symbol,name FROM shares WHERE symbol=?',sym);if(!s)err('Share not found',404);await db.batch([q(db,'DELETE FROM holdings WHERE symbol=?',sym),q(db,'DELETE FROM trades WHERE symbol=?',sym),q(db,'DELETE FROM clearing_orders WHERE symbol=?',sym),q(db,'DELETE FROM price_history WHERE symbol=?',sym),q(db,'UPDATE signals SET symbol=NULL WHERE symbol=?',sym),q(db,'DELETE FROM shares WHERE symbol=?',sym),audit(db,actor.id,'Share deleted',sym,s.name||sym)]);return json({ok:true})}
 if(path==='admin/credit'){const amount=Number(b.amount),s=await one(db,"SELECT * FROM accounts WHERE id=? AND role='student'",String(b.id||''));if(!s||!Number.isSafeInteger(amount)||amount===0||Math.abs(amount)>1e10||!validText(b.reason,3,240))err('Enter valid credit amount and reason');if(s.balance+amount<0)err('Balance cannot be negative');try{await run(db,'INSERT INTO credits(id,student,amount,reason,actor,created_at) VALUES(?,?,?,?,?,?)',uuid(),s.id,amount,b.reason.trim(),actor.id,now())}catch(e){clearingError(e)}return json({ok:true})}
 if(path==='admin/signal'){if(!validText(b.title,3,100)||!validText(b.body,3,1000)||!['Event','Announcement','Price update','Policy'].includes(b.category)||b.symbol&&!symFormat.test(b.symbol))err('Invalid announcement');const id=b.id||uuid(),t=now();if(b.id&&!await one(db,'SELECT id FROM signals WHERE id=? AND archived=0',id))err('Signal not found',404);await db.batch([q(db,'INSERT INTO signals(id,title,category,symbol,impact,body,published,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,category=excluded.category,symbol=excluded.symbol,impact=excluded.impact,body=excluded.body,published=excluded.published,updated_at=excluded.updated_at',id,b.title.trim(),b.category,b.symbol||null,String(b.impact||'').slice(0,60),b.body.trim(),b.published?1:0,t,t),audit(db,actor.id,b.published?'Signal published':'Draft saved',id,b.title.trim())]);return json({ok:true})}
 if(path==='admin/reset-market'&&method==='POST'){
  const startPrice=Number(b.price??10000);
  if(!Number.isSafeInteger(startPrice)||startPrice<100||startPrice>1000000000)err('Starting price must be between ₹1 and ₹10,000,000');
  const startCredit=b.credit!==undefined&&b.credit!==null&&b.credit!==''?Number(b.credit):Number(config.initial_credit||1000000);
  if(!Number.isSafeInteger(startCredit)||startCredit<0||startCredit>10000000000)err('Starting credit must be valid');
  const t=now();
  await db.batch([
   q(db,"UPDATE shares SET price=?,previous=?,opening=?,high=?,low=?,reference_price=?,ltp=?,cpi=NULL,prev_cpi=NULL,rating=NULL,halted=0,active=1,updated_at=?",startPrice,startPrice,startPrice,startPrice,startPrice,startPrice,startPrice,t),
   q(db,'UPDATE price_history SET archived=1 WHERE archived=0'),
   q(db,'UPDATE signals SET archived=1 WHERE archived=0'),
   q(db,"INSERT INTO price_history(symbol,price,reason,actor,created_at,archived) SELECT symbol,?,'Market reset to starting value',?,?,0 FROM shares",startPrice,actor.id,t),
   q(db,"UPDATE accounts SET balance=?,initial_credit=?,updated_at=? WHERE role='student'",startCredit,startCredit,t),
   q(db,'DELETE FROM holdings'),
   q(db,"UPDATE limit_orders SET status='cancelled',remaining_qty=0,reserved_cash=0,reserved_qty=0,updated_at=? WHERE status IN('open','partial')",t),
   q(db,"UPDATE clearing_orders SET status='rejected',decided_at=?,decided_by=?,reason='Market reset' WHERE status='pending'",t,actor.id),
   q(db,"UPDATE config SET initial_credit=?,market='closed' WHERE id=1",startCredit),
   audit(db,actor.id,'Market reset','CCX',`All shares reset to ${startPrice}; all student balances reset to ${startCredit}; accounts & history preserved`)
  ]);
  return json({ok:true});
 }
 if(path==='admin/settings'){const {initial_credit,max_order,max_change,trading_start,trading_end,scheduled,demo_login}=b;const max_buy_per_share=Number(b.max_buy_per_share??0),max_sell_per_order=Number(b.max_sell_per_order??0),auto_settlement=b.auto_settlement?1:0;if(!Number.isSafeInteger(initial_credit)||initial_credit<0||initial_credit>1e10||!Number.isSafeInteger(max_order)||max_order<1||max_order>10000||!Number.isInteger(max_buy_per_share)||max_buy_per_share<0||max_buy_per_share>10000||!Number.isInteger(max_sell_per_order)||max_sell_per_order<0||max_sell_per_order>10000||!Number.isInteger(max_change)||max_change<1||max_change>100||!/^([01]\d|2[0-3]):[0-5]\d$/.test(trading_start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(trading_end)||trading_start>=trading_end)err('Invalid settings');if(config.launch_at&&demo_login)err('Campus launch is locked; trial mode cannot be restored',409);if(!demo_login&&actor.mock)err('Change your admin password before disabling test accounts');await db.batch([q(db,'UPDATE config SET initial_credit=?,max_order=?,max_buy_per_share=?,max_sell_per_order=?,max_change=?,trading_start=?,trading_end=?,scheduled=?,auto_settlement=?,demo_login=? WHERE id=1',initial_credit,max_order,max_buy_per_share,max_sell_per_order,max_change,trading_start,trading_end,scheduled?1:0,auto_settlement,demo_login?1:0),audit(db,actor.id,'Settings updated','CCX'),...(!demo_login?[q(db,"UPDATE accounts SET active=0,updated_at=? WHERE id IN(SELECT id FROM ccx_trial_accounts)",now()),q(db,"DELETE FROM sessions WHERE user IN(SELECT id FROM ccx_trial_accounts)"),audit(db,actor.id,'Fictional accounts disabled','CCX')]:[])]);return json({ok:true})}
 }
 err('Not found',404)
 }catch(e){if(!e.status)console.error('CCX API error',String(e.message));return json({error:e.status?e.message:'Something went wrong. Please try again.'},e.status||500)}}
