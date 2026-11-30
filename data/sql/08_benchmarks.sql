-- Queries for a later measurement run, after COPY, constraints, indexes, and ANALYZE.
-- Do not treat the latency targets as results. Nothing here has been executed.
-- Targets for that later run: point lookup 1–10 ms, one shift's history up to 30 ms,
-- a short time slice 30–100 ms. Record EXPLAIN (ANALYZE, BUFFERS), not only latency.
--
-- Session limits below apply only to the connection that runs this file.

SET work_mem = '4MB';
SET max_parallel_workers_per_gather = 0;
SET jit = off;

-- Point lookup. Primary key.
EXPLAIN (ANALYZE, BUFFERS)
SELECT *
FROM drivee_data.orders
WHERE order_id = 740416;

-- Short created_ts slice. BRIN, then a heap filter.
EXPLAIN (ANALYZE, BUFFERS)
SELECT order_id, created_ts, status, passenger_price
FROM drivee_data.orders
WHERE created_ts >= TIMESTAMP '2025-12-01 08:00:00'
  AND created_ts < TIMESTAMP '2025-12-01 08:15:00';

-- One calendar day of orders.
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(*)
FROM drivee_data.orders
WHERE created_ts >= TIMESTAMP '2025-12-01 00:00:00'
  AND created_ts < TIMESTAMP '2025-12-02 00:00:00';

-- One driver's shifts.
EXPLAIN (ANALYZE, BUFFERS)
SELECT shift_id, shift_start, shift_end, rides, earnings
FROM drivee_data.shifts
WHERE driver_id = 250
  AND shift_start >= TIMESTAMP '2025-12-01 00:00:00'
  AND shift_start < TIMESTAMP '2025-12-02 00:00:00'
ORDER BY shift_start;

-- Earnings of one driver over the loaded period.
EXPLAIN (ANALYZE, BUFFERS)
SELECT coalesce(sum(earnings), 0) AS earnings
FROM drivee_data.shifts
WHERE driver_id = 250
  AND shift_start >= TIMESTAMP '2025-12-01 00:00:00'
  AND shift_start < TIMESTAMP '2025-12-22 00:00:00';

-- Bids of one driver during one shift. shift_id is a residual filter.
EXPLAIN (ANALYZE, BUFFERS)
SELECT order_id, bid_ts, bid_price, outcome
FROM drivee_data.bids
WHERE driver_id = 709
  AND shift_id = 27393
ORDER BY bid_ts;

-- Bid history of one driver for one day.
EXPLAIN (ANALYZE, BUFFERS)
SELECT order_id, shift_id, bid_ts, outcome
FROM drivee_data.bids
WHERE driver_id = 709
  AND bid_ts >= TIMESTAMP '2025-12-01 00:00:00'
  AND bid_ts < TIMESTAMP '2025-12-02 00:00:00'
ORDER BY bid_ts;

-- Notification history of one driver for one day.
EXPLAIN (ANALYZE, BUFFERS)
SELECT order_id, shift_id, sent_ts, status, wave
FROM drivee_data.smart_notifications
WHERE driver_id = 709
  AND sent_ts >= TIMESTAMP '2025-12-01 00:00:00'
  AND sent_ts < TIMESTAMP '2025-12-02 00:00:00'
ORDER BY sent_ts;

-- Demand in one zone for one hour. Primary key (zone, slot_start).
EXPLAIN (ANALYZE, BUFFERS)
SELECT slot_start, orders, rides, drivers_in_feed
FROM drivee_data.zone_demand
WHERE zone = '1'
  AND slot_start >= TIMESTAMP '2025-12-01 08:00:00'
  AND slot_start < TIMESTAMP '2025-12-01 09:00:00'
ORDER BY slot_start;

-- Distance between two zones. Primary key.
EXPLAIN (ANALYZE, BUFFERS)
SELECT distance_km
FROM drivee_data.zone_distances
WHERE zone_a = 1
  AND zone_b = 2;
