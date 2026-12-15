import {spawn} from 'node:child_process';import fs from 'node:fs';import assert from 'node:assert';import {createClient} from '@libsql/client';
fs.rmSync('/tmp/mhb.db',{force:true});const db=createClient({url:'file:/tmp/mhb.db'});
for(const f of ['../src/database/migrations/001_initial.sql','./migrations/004_maghreb.sql','./migrations/005_one_seat_per_user.sql'])await db.executeMultiple(fs.readFileSync(new URL(f,import.meta.url),'utf8'));
const O='http://127.0.0.1:3198',s=spawn('node',['server.mjs'],{stdio:'inherit',env:{...process.env,TURSO_DATABASE_URL:'file:/tmp/mhb.db',MH_SESSION_SECRET:'s'.repeat(40),MH_RESERVE_MB:'0',MH_KEY:'cd'.repeat(32),MH_ORIGIN:O,MH_PORT:'3198',MH_ALLOW_PRIVATE:'1',MH_INSECURE:'1'}});
await new Promise(r=>setTimeout(r,1500));
const call=async(p,d,c='')=>{const r=await fetch(`${O}/maghreb/api/${p}`,{method:'POST',headers:{origin:O,cookie:c},body:JSON.stringify(d||{})});return {s:r.status,j:await r.json(),c:r.headers.get('set-cookie')?.split(';')[0]}};
try{const c=[];for(const n of ['alice','bobby']){const r=await call('register',{name:n,email:n+'@x.io',password:'password123',confirm:'password123'});c.push(r.c)}
 assert.equal((await call('control',{action:'start'},c[0])).s,403);
 for(const [i,x] of c.entries()){await call('claim',{slot:i+1},x);assert.equal((await call('save',{name:'b'+i,host:'127.0.0.1',port:1,username:'Bot_'+i,password:'secretpw'},x)).s,200);assert.equal((await call('control',{action:'start'},x)).s,200)}
 await new Promise(r=>setTimeout(r,4000));
 const st=async x=>(await call('state',{},x)).j.bot;
 assert.notEqual((await st(c[0])).state,'offline');assert.notEqual((await st(c[1])).state,'offline');
 await call('control',{action:'stop'},c[0]);assert.equal((await st(c[0])).state,'offline');assert.notEqual((await st(c[1])).state,'offline');
 assert.equal((await call('control',{action:'restart'},c[1])).s,200);assert.ok(!JSON.stringify(await st(c[1])).includes('secretpw'));
 assert.equal((await db.execute("SELECT secret FROM mh_minebots LIMIT 1")).rows[0].secret.includes('secretpw'),false);
 console.log('bots: 2 independent bots, stop/restart, limits of access, encrypted secret: PASSED')}finally{s.kill()}
