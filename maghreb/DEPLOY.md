# Maghreb deployment (independent of the Terminal)
Only `/opt/dwt/maghreb` is updated. Terminal code, env files and nginx are never overwritten.

1. Export the Turso database (keep a copy). `deploy-maghreb.sh` also archives /opt/dwt/maghreb and /etc/nginx to /root/backup-<date>.
2. `./deploy-maghreb.sh /path/to/extracted/maghreb` first lists pending migrations and every slot migration 005 would release (changes nothing). After you review that output, rerun with `--apply-migrations`. It restarts `maghreb`, checks all four services and runs `nginx -t`; it never reloads nginx.
3. Env file `/etc/dwt/maghreb.env` (see env.example). Required: MH_KEY and MH_SESSION_SECRET (each from `openssl rand -hex 32`), MH_ORIGIN.
4. First admin: register in /maghreb, then `node --env-file=/etc/dwt/maghreb.env admin.mjs you@example.com`.

## If Terminal shows Unauthorized
Run `./diagnose-terminal.sh` (read-only). Two causes are possible from my first build:
- `src/lib/auth.ts` contained a query on table `mh_members`. If that file is deployed and the table is missing or renamed, every Terminal session check fails. Restore the original auth.ts from your pre-Maghreb backup (or from this ZIP, where it is byte-identical to your original), rebuild, restart dwt-app. Existing users, passwords and sessions are not touched.
- The first build also set a cookie named `dwt_session` on the main domain, which can clash with the Terminal cookie. Current code uses `mh_session` (Path=/maghreb). Clear cookies for the site once in your browser, then log in to Terminal again.
If you ran the first build, disable accounts it created in the Terminal table: `UPDATE users SET is_active=0 WHERE id IN (SELECT user_id FROM mh_members);` (back up first).

## Nginx duplicate server_name
The warning means two files in /etc/nginx/sites-enabled or conf.d declare the same server_name. Use diagnose-terminal.sh to see which. Remove the older file's symlink only after backup and `nginx -t`. The repo's deploy/nginx.conf contains one block per host.

## Rollback
`systemctl stop maghreb`, `tar xzf /root/backup-*/maghreb.tgz -C /`, `systemctl start maghreb`. The mh_ tables can stay.

Same-origin note: /maghreb shares a web origin with the main site. A subdomain would isolate them more strongly.

## Migration 005 rollback
005 copies the original assignments into `mh_seats_backup_005` before changing anything, then releases duplicate assignments (keeping each user's lowest-numbered slot) and adds a unique index. To undo:
`DROP INDEX mh_seats_one_per_user; UPDATE mh_seats SET user_id=(SELECT user_id FROM mh_seats_backup_005 b WHERE b.id=mh_seats.id);`
(Restoring duplicates is only useful for investigation; the app would still reject new double claims.)

## About Terminal "Unauthorized" (see report)
The gateway returns "Unauthorized" when /terminal/ is opened without a valid `__Host-dwt_term` cookie, or when a one-time ticket cannot be exchanged with the manager socket. Always open the Terminal from the main site. `diagnose-terminal.sh` checks the socket and services.
