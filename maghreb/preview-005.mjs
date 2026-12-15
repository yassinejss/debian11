// Read-only: lists the seat rows migration 005 would release. Changes nothing.
import {createClient} from '@libsql/client';
const db=createClient({url:process.env.TURSO_DATABASE_URL,authToken:process.env.TURSO_AUTH_TOKEN});
const r=(await db.execute('SELECT id,user_id FROM mh_seats WHERE user_id IN (SELECT user_id FROM mh_seats WHERE user_id IS NOT NULL GROUP BY user_id HAVING COUNT(*)>1) ORDER BY user_id,id')).rows;
const seen=new Set();let n=0;for(const x of r){const keep=!seen.has(x.user_id);seen.add(x.user_id);if(!keep)n++;console.log(`slot ${x.id} user ${x.user_id}: ${keep?'KEEP':'WOULD RELEASE'}`)}
console.log(r.length?`${n} slot assignment(s) would be released`:'No duplicate assignments found; migration 005 would only add the unique index');
