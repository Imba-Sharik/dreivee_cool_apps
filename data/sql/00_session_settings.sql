-- Session settings for one import or benchmark connection.
-- They are not saved, do not change postgresql.conf, and do not affect
-- other sessions, including the Django backend.
--
-- Real memory this session may allocate:
--   maintenance_work_mem  — one index build or VACUUM in this session.
--   work_mem              — each sort or hash node of a query, and again
--                           for every parallel worker. It is not a single
--                           database-wide pool.
-- Planner hints, not allocations:
--   effective_cache_size, random_page_cost, cpu_*_cost.
-- Postmaster allocations, not settable here and left unchanged:
--   shared_buffers, max_connections, wal_buffers.
--
-- Production RAM is unknown. 64 MiB is a ceiling for this one session,
-- not a recommended global budget. Do not turn off fsync, full_page_writes,
-- or synchronous_commit. Do not use UNLOGGED tables.

-- 1MB, 2MB and 4MB produced the same plans and no temporary files.
SET work_mem = '1MB';
SET maintenance_work_mem = '64MB';
SET max_parallel_workers_per_gather = 0;
SET max_parallel_maintenance_workers = 0;
SET jit = off;
SET statement_timeout = 0;
SET lock_timeout = '5s';
SET idle_in_transaction_session_timeout = '60s';
