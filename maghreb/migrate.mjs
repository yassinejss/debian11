// Applies only migrations not yet recorded. Use --dry-run to list pending ones without changing anything.
import fs from 'node:fs';import {createClient} from '@libsql/client';
const db=createClient({url:process.env.TURSO_DATABASE_URL,authToken:process.env.TURSO_AUTH_TOKEN}),dry=process.argv.includes('--dry-run'),dir=new URL('./migrations/',import.meta.url);
if(!dry)await db.execute('CREATE TABLE IF NOT EXISTS mh_migrations(name TEXT PRIMARY KEY)');
const done=new Set(await db.execute('SELECT name FROM mh_migrations').then(r=>r.rows.map(x=>x.name),()=>[]));
for(const f of fs.readdirSync(dir).sort()){if(done.has(f))continue;if(dry){console.log('pending',f);continue}
 for(const s of fs.readFileSync(new URL(f,dir),'utf8').split(';').map(x=>x.trim()).filter(Boolean))await db.execute(s);
 await db.execute({sql:'INSERT INTO mh_migrations VALUES(?)',args:[f]});console.log('applied',f)}
