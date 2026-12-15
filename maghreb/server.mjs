import http from 'node:http';import fs from 'node:fs';import os from 'node:os';import crypto from 'node:crypto';import {fork} from 'node:child_process';
import {createClient} from '@libsql/client';import argon2 from 'argon2';
const E=process.env,KEY=Buffer.from(E.MH_KEY||'','hex');const SS=E.MH_SESSION_SECRET||'';if(SS.length<32)throw new Error('MH_SESSION_SECRET must be 32+ characters');
if(KEY.length!==32)throw new Error('MH_KEY must be 64 hex characters');
const db=createClient({url:E.TURSO_DATABASE_URL,authToken:E.TURSO_AUTH_TOKEN});
const q=async(sql,...args)=>(await db.execute({sql,args})).rows,sha=t=>crypto.createHmac('sha256',SS).update(t).digest('hex'),token=req=>/(?:^|; )mh_session=([^;]+)/.exec(req.headers.cookie||'')?.[1]||'';
const seal=s=>{const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',KEY,iv),d=Buffer.concat([c.update(s),c.final()]);return Buffer.concat([iv,c.getAuthTag(),d]).toString('base64')};
const open=s=>{const b=Buffer.from(s,'base64'),d=crypto.createDecipheriv('aes-256-gcm',KEY,b.subarray(0,12));d.setAuthTag(b.subarray(12,28));return d.update(b.subarray(28),undefined,'utf8')+d.final('utf8')};
const fail=(code,msg)=>{throw Object.assign(new Error(msg),{code})};
const log=(id,line)=>q('INSERT INTO mh_events(user_id,line) VALUES(?,?)',id,line.slice(0,300)).then(()=>q('DELETE FROM mh_events WHERE user_id=? AND id NOT IN (SELECT id FROM mh_events WHERE user_id=? ORDER BY id DESC LIMIT 100)',id,id)).catch(()=>{});
const audit=(actor,action,target,detail)=>q('INSERT INTO mh_audit(actor,action,target,detail) VALUES(?,?,?,?)',actor,action,target||null,detail||null).catch(()=>{});
const live=new Map(),RAM=Number(E.MH_BOT_RAM_MB||300),CPU=Number(E.MH_BOT_CPU_PERCENT||50),RESERVE=Number(E.MH_RESERVE_MB||512);
async function start(id){
 if(live.has(id))return;if(os.freemem()/1048576<RESERVE)fail(503,'Server is low on memory, try later');const run={state:'connecting'};live.set(id,run);
 try{const [b]=await q('SELECT b.*,u.active is_active FROM mh_minebots b JOIN mh_users u ON u.id=b.user_id WHERE user_id=?',id);
 if(!b||!b.is_active)fail(400,'No bot or account suspended');
 const cfg={...JSON.parse(b.config),password:b.secret?open(b.secret):'',allowPrivate:E.MH_ALLOW_PRIVATE==='1'};
 if(live.get(id)!==run)return;
 const p=run.p=fork(new URL('./worker.cjs',import.meta.url),{env:{},execArgv:[`--max-old-space-size=${RAM}`]});
 p.on('message',m=>{if(m.log)log(id,m.log);if(m.state){Object.assign(run,m);if(m.rss){run.over=m.rss>RAM*1048576||m.cpu>CPU?(run.over||0)+1:0;if(run.over>=5){log(id,'Resource limit exceeded; restarting');p.kill('SIGKILL')}}if(m.state==='afk')q('UPDATE mh_minebots SET last_online=unixepoch() WHERE user_id=?',id).catch(()=>{})}});
 p.on('error',e=>log(id,e.message));
 p.on('exit',code=>{if(live.get(id)!==run)return;if(code===2){run.state='error';run.p=null;return}live.delete(id);log(id,'Bot process exited; retrying in 10s');
  setTimeout(async()=>{const [x]=await q('SELECT enabled FROM mh_minebots WHERE user_id=?',id);if(x?.enabled)start(id).catch(()=>{})},10000)});
 try{os.setPriority(p.pid,10)}catch{}
 p.send(cfg);
 }catch(e){live.delete(id);throw e}
}
async function stop(id){const r=live.get(id);live.delete(id);const p=r?.p;if(!p||p.exitCode!==null)return;await new Promise(res=>{const t=setTimeout(()=>p.kill('SIGKILL'),3000);p.once('exit',()=>{clearTimeout(t);res()});p.kill('SIGTERM')})}
async function control(id,act){
 if(!['start','stop','restart'].includes(act))fail(400,'Unknown action');
 if(act!=='stop'&&!(await q('SELECT 1 FROM mh_seats WHERE user_id=?',id)).length)fail(403,'Claim a slot first');
 if(act!=='start')await stop(id);
 if(act==='restart'||act==='start'&&live.get(id)?.state==='error')await stop(id);
 await q('UPDATE mh_minebots SET enabled=? WHERE user_id=?',act==='stop'?0:1,id);
 if(act!=='stop')await start(id);log(id,'Action: '+act);
}
const hits=new Map();setInterval(()=>hits.clear(),900000).unref();
const cookie=(res,v,age)=>{res.setHeader('Set-Cookie',`mh_session=${v}; Path=/maghreb; HttpOnly; SameSite=Strict; Max-Age=${age}${E.MH_INSECURE==='1'?'':'; Secure'}`)};
async function session(res,id,req){await q('DELETE FROM mh_sessions WHERE token=? OR expires<unixepoch()',sha(token(req)));
 const t=crypto.randomBytes(32).toString('hex');await q('INSERT INTO mh_sessions VALUES(?,?,unixepoch()+86400)',sha(t),id);cookie(res,t,86400)}
async function me(req){const t=token(req);if(!t)return;
 return (await q('SELECT u.id,u.name,u.email,u.admin,u.hash FROM mh_sessions s JOIN mh_users u ON u.id=s.user_id WHERE s.token=? AND s.expires>unixepoch() AND u.active=1',sha(t)))[0]}
function config(d){const c={};for(const k of ['name','host','username','version','smpCommand','afkCommand','areaCommand'])c[k]=String(d[k]??'').trim().slice(0,100);
 c.port=Number(d.port||25565);
 if(!c.name||!/^[a-zA-Z0-9.-]+$/.test(c.host)||!/^\w{3,16}$/.test(c.username)||!Number.isInteger(c.port)||c.port<1||c.port>65535)fail(400,'Check name, host, port and Minecraft username');
 for(const k of ['smpCommand','afkCommand','areaCommand'])if(c[k]&&!c[k].startsWith('/'))fail(400,'Commands must start with /');return c}
async function state(u){const [slot]=await q('SELECT id FROM mh_seats WHERE user_id=?',u.id),[b]=await q('SELECT * FROM mh_minebots WHERE user_id=?',u.id),r=live.get(u.id);
 return {user:{name:u.name,email:u.email,admin:!!u.admin},slot:slot?.id,slots:await q('SELECT id,user_id IS NOT NULL taken,user_id=? mine FROM mh_seats ORDER BY id',u.id),
 bot:b&&{...JSON.parse(b.config),state:r?.state||'offline',startedAt:r?.startedAt,mb:Math.round((r?.rss||0)/1048576),cpu:Math.round(r?.cpu||0),lastOnline:b.last_online,logs:await q('SELECT at,line FROM mh_events WHERE user_id=? ORDER BY id DESC LIMIT 40',u.id)}}}
async function api(path,d,req,res){
 if(path==='register'||path==='login'){const ip=req.headers['x-real-ip']||req.socket.remoteAddress;hits.set(ip,(hits.get(ip)||0)+1);if(hits.get(ip)>20)fail(429,'Too many attempts, wait 15 minutes');
  const email=String(d.email||'').trim().toLowerCase(),pw=String(d.password||'');
  if(path==='login'){const [u]=await q('SELECT id,hash FROM mh_users WHERE (email=? OR name=?) AND active=1',email,String(d.email||'').trim());
   if(!u||!await argon2.verify(u.hash,pw))fail(401,'Wrong email or password');return session(res,u.id,req)}
  const name=String(d.name||'').trim();
  if(!/^\w{3,24}$/.test(name)||!/^\S+@\S+\.\S+$/.test(email)||pw.length<10||pw.length>200)fail(400,'Username: 3–24 letters, digits or _. Valid email. Password: 10+ characters');
  if(pw!==d.confirm)fail(400,'Passwords do not match');
  const id=crypto.randomUUID(),hash=await argon2.hash(pw,{type:argon2.argon2id});
  await q('INSERT INTO mh_users(id,name,email,hash) VALUES(?,?,?,?)',id,name,email,hash).catch(()=>fail(409,'Username or email already used'));
  return session(res,id,req)}
 if(path==='public'){const [r]=await q('SELECT COUNT(*) total,COUNT(user_id) taken FROM mh_seats');return {total:r.total,taken:r.taken,online:[...live.values()].filter(x=>x.state==='afk').length}}
 const u=await me(req);if(!u)fail(401,'Log in first');
 if(path==='state')return state(u);
 if(path==='logout'){await q('DELETE FROM mh_sessions WHERE token=?',sha(token(req)));return cookie(res,'',0)}
 if(path==='claim'){const n=Number(d.slot);if(!Number.isInteger(n))fail(400,'Invalid slot');
  const [own]=await q('SELECT id FROM mh_seats WHERE user_id=?',u.id);if(own)fail(409,'You already have slot '+own.id);
  const r=await db.execute({sql:'UPDATE mh_seats SET user_id=? WHERE id=? AND user_id IS NULL AND NOT EXISTS(SELECT 1 FROM mh_seats WHERE user_id=?)',args:[u.id,n,u.id]}).catch(()=>({rowsAffected:0}));
  if(!r.rowsAffected)fail(409,'That slot is no longer available');await log(u.id,'Claimed slot '+n);await audit(u.id,'claim',u.id,'slot '+n);return}
 if(path==='save'){if(!(await q('SELECT 1 FROM mh_seats WHERE user_id=?',u.id)).length)fail(403,'Claim a slot first');const c=config(d);
  await q('INSERT INTO mh_minebots(user_id,config,secret) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET config=excluded.config,secret=COALESCE(excluded.secret,secret)',u.id,JSON.stringify(c),d.password?seal(String(d.password).slice(0,100)):null);
  if(live.has(u.id))await control(u.id,'restart');return}
 if(path==='control')return control(u.id,d.action);
 const remove=async id=>{await stop(id);await q('DELETE FROM mh_minebots WHERE user_id=?',id);await q('UPDATE mh_seats SET user_id=NULL WHERE user_id=?',id)};
 if(path==='delete')return remove(u.id);
 if(path==='erase'){if(d.confirm!=='DELETE'||!await argon2.verify(u.hash,String(d.password||'')))fail(403,'Type DELETE and your correct password');
  await remove(u.id);for(const t of ['mh_events','mh_sessions'])await q(`DELETE FROM ${t} WHERE user_id=?`,u.id);await q('DELETE FROM mh_users WHERE id=?',u.id);
  await q("INSERT INTO mh_events(user_id,line) VALUES(?,'account deleted')",u.id);return cookie(res,'',0)}
 if(path==='admin'){if(!u.admin)fail(403,'Admins only');
  if(d.action==='delete')await remove(d.id);else if(d.action==='suspend'){const r=await db.execute({sql:'UPDATE mh_users SET active=0 WHERE id=? AND admin=0',args:[d.id]});if(r.rowsAffected)await stop(d.id)}
  else if(d.action==='capacity'){const n=Math.min(100,Math.max(0,Number(d.n)|0));for(let i=1;i<=n;i++)await q('INSERT OR IGNORE INTO mh_seats(id) VALUES(?)',i);await q('DELETE FROM mh_seats WHERE id>? AND user_id IS NULL',n)}
  else if(d.action==='release'){const n=Number(d.seat),[o]=await q('SELECT user_id FROM mh_seats WHERE id=?',n);if(!o)fail(404,'No such slot');await q('UPDATE mh_seats SET user_id=NULL WHERE id=?',n);if(o.user_id)await control(o.user_id,'stop');await log(u.id,`Released slot ${n} (owner ${o.user_id||'none'})`)}
  else if(d.action==='assign'){const n=Number(d.seat);if(!(await q('SELECT 1 FROM mh_users WHERE id=?',String(d.id))).length)fail(404,'No such user');
   const r=await db.batch([{sql:'UPDATE mh_seats SET user_id=NULL WHERE user_id=? AND EXISTS(SELECT 1 FROM mh_seats WHERE id=? AND user_id IS NULL)',args:[d.id,n]},{sql:'UPDATE mh_seats SET user_id=? WHERE id=? AND user_id IS NULL',args:[d.id,n]}],'write');
   if(!r[1].rowsAffected)fail(409,'Slot is occupied or does not exist');await log(u.id,`Assigned slot ${n} to ${d.id}`)}
  else if(d.action)await control(d.id,d.action);
  if(d.action)await audit(u.id,d.action,String(d.id||d.seat||d.n||''),d.seat?'slot '+d.seat:'');
  return {audit:await q('SELECT a.at,a.action,a.detail,x.name actor,t.name tname FROM mh_audit a LEFT JOIN mh_users x ON x.id=a.actor LEFT JOIN mh_users t ON t.id=a.target ORDER BY a.id DESC LIMIT 40'),seats:await q('SELECT s.id,s.user_id,u.name owner FROM mh_seats s LEFT JOIN mh_users u ON u.id=s.user_id ORDER BY s.id'),stats:{users:(await q('SELECT COUNT(*) n FROM mh_users'))[0].n,online:[...live.values()].filter(r=>r.state==='afk').length},users:(await q('SELECT u.id,u.name username,u.active is_active,s.id slot,b.config IS NOT NULL bot FROM mh_users u LEFT JOIN mh_seats s ON s.user_id=u.id LEFT JOIN mh_minebots b ON b.user_id=u.id')).map(x=>({...x,state:live.get(x.id)?.state||'offline',mb:Math.round((live.get(x.id)?.rss||0)/1048576),cpu:Math.round(live.get(x.id)?.cpu||0)})),
   logs:await q('SELECT u.name username,l.line FROM mh_events l JOIN mh_users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 30'),load:os.loadavg()[0].toFixed(2),freeMb:os.freemem()>>20}}
 fail(404,'Not found')}
http.createServer(async(req,res)=>{try{
 const path=req.url.split('?')[0];
 if(req.method==='GET'&&/^\/maghreb\/?$/.test(path)){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'});return res.end(fs.readFileSync(new URL('./ui.html',import.meta.url)))}
 if(req.method!=='POST'||!path.startsWith('/maghreb/api/'))fail(404,'Not found');
 if(req.headers.origin!==E.MH_ORIGIN)fail(403,'Bad origin');
 let s='';for await(const c of req){s+=c;if(s.length>5000)fail(413,'Too large')}
 const out=await api(path.slice(13),JSON.parse(s||'{}'),req,res);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(out||{}));
}catch(e){const c=typeof e.code==='number'?e.code:500;if(c===500)console.error(e.message);res.writeHead(c,{'Content-Type':'application/json'});res.end(JSON.stringify({error:c===500?'Server error':e.message}))}
}).listen(Number(E.MH_PORT||3100),'127.0.0.1');
for(const b of await q('SELECT user_id FROM mh_minebots WHERE enabled=1'))start(b.user_id).catch(e=>console.error(e.message));
for(const s of ['SIGTERM','SIGINT'])process.on(s,async()=>{await Promise.all([...live.keys()].map(stop));process.exit(0)});
