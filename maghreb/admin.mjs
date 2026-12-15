import {createClient} from '@libsql/client';
const db=createClient({url:process.env.TURSO_DATABASE_URL,authToken:process.env.TURSO_AUTH_TOKEN});
const r=await db.execute({sql:'UPDATE mh_users SET admin=1 WHERE email=?',args:[String(process.argv[2]).toLowerCase()]});
console.log(r.rowsAffected?'Admin granted':'No Maghreb account with that email');
