-- Not part of the default load. Run a statement only if a measured EXPLAIN
-- misses the latency target or if parent DELETE/UPDATE becomes a real workload.
-- Creating these duplicates disk and write cost for queries the mandatory
-- indexes already serve.

-- Btree if orders_created_ts_brin reads too many heap pages for a 15-minute slice.
-- CREATE INDEX orders_created_ts_btree
--     ON drivee_data.orders (created_ts);

-- BRIN if a global bid_ts range is added later. Driver history does not use it.
-- The bids file is ordered by bid_ts. sent_ts is not ordered; do not BRIN it.
-- CREATE INDEX bids_bid_ts_brin
--     ON drivee_data.bids USING brin (bid_ts)
--     WITH (pages_per_range = 32);

-- Equality on (driver_id, shift_id) if the residual shift_id filter is too slow.
-- CREATE INDEX bids_driver_shift_idx
--     ON drivee_data.bids (driver_id, shift_id);

-- Child indexes for FK checks on parent delete or update.
-- The listed reads do not need them. bids.order_id is already the primary-key prefix.
-- smart_notifications.shift_id is already the primary-key prefix.
-- CREATE INDEX bids_shift_id_idx
--     ON drivee_data.bids (shift_id);
-- CREATE INDEX smart_notifications_order_id_idx
--     ON drivee_data.smart_notifications (order_id);

-- Index-only earnings. The shifts table is 35705 rows; the heap fetch is small.
-- CREATE INDEX shifts_driver_start_earnings_idx
--     ON drivee_data.shifts (driver_id, shift_start)
--     INCLUDE (earnings);
