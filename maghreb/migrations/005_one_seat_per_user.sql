CREATE TABLE IF NOT EXISTS mh_seats_backup_005 AS SELECT id,user_id FROM mh_seats;
UPDATE mh_seats SET user_id=NULL WHERE user_id IS NOT NULL AND id NOT IN (SELECT MIN(id) FROM mh_seats WHERE user_id IS NOT NULL GROUP BY user_id);
CREATE UNIQUE INDEX IF NOT EXISTS mh_seats_one_per_user ON mh_seats(user_id) WHERE user_id IS NOT NULL;
