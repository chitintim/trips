-- TWO INDEXES for 20261222130000_dashboard_rpc.sql, built WITHOUT locking writes. NOT a migration: do not put this file in supabase/migrations, and do not run it as one block.
--
-- WHY A SEPARATE SCRIPT: CREATE INDEX CONCURRENTLY lets people keep writing to the table while the index builds, but PostgreSQL refuses it inside a transaction block, and the SQL editor
-- (and every migration runner) wraps a pasted batch in one. So: paste ONE statement below, press Run, wait for "Success", then paste the next. Never select both together.
-- WHY THESE TWO: notifications.user_id and trip_chat_messages.user_id are foreign keys to users with no index. Today the tables are small (a few hundred rows) and nothing is slow; the index
-- matters when a person is deleted (the database checks both tables for their rows) and as the tables grow. The dashboard function works with or without them, and they can be built
-- before or after the migration.
-- SAFE TO RE-RUN: IF NOT EXISTS skips an index that is already there.
--
-- IF A RUN IS INTERRUPTED (the editor times out, the connection drops), PostgreSQL can leave an INVALID index behind: it exists, is never used and still slows writes, and
-- IF NOT EXISTS will skip it because the name is taken. Check with statement 3. If it shows indisvalid = false for either index, run, alone:
--     DROP INDEX CONCURRENTLY IF EXISTS public.idx_notifications_user_id;          (or the other name)
-- and then run that index's CREATE statement again.
--
-- ROLLBACK: DROP INDEX CONCURRENTLY IF EXISTS public.idx_notifications_user_id;  and  DROP INDEX CONCURRENTLY IF EXISTS public.idx_trip_chat_messages_user_id;  (each alone).

-- 1. (run alone)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notifications_user_id ON public.notifications (user_id);

-- 2. (run alone)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_trip_chat_messages_user_id ON public.trip_chat_messages (user_id);

-- 3. VERIFY (read-only; run alone). Both rows must show indisvalid = true and indisready = true.
SELECT c.relname AS index_name, i.indisvalid, i.indisready
FROM pg_index i
JOIN pg_class c ON c.oid = i.indexrelid
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN ('idx_notifications_user_id', 'idx_trip_chat_messages_user_id')
ORDER BY c.relname;
