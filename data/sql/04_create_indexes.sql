-- Mandatory secondary indexes. Primary keys are already indexes.
-- No duplicate of a primary-key prefix. No index on every column.
--
-- orders(order_id)                         point lookup, from the primary key
-- orders_created_ts_brin                   time range; COPY loads created_ts in order
-- shifts(shift_id)                         point lookup, from the primary key
-- shifts_driver_start_idx                  one driver's shifts and earnings over time
-- bids(order_id, driver_id, bid_ts)        bids of one order, from the primary key
-- bids_driver_ts_idx                       one driver's bids over time
-- smart_notifications(shift_id, order_id, sent_ts)
--                                          primary key; not the driver history path
-- smart_notifications_driver_sent_idx      one driver's notifications over time
-- zone_demand(zone, slot_start)            zone plus time, from the primary key
-- zone_distances(zone_a, zone_b)           one pair, from the primary key
--
-- A shift-scoped bid lookup uses bids_driver_ts_idx and filters shift_id.
-- That residual filter is cheap at a few hundred bids per driver.
-- BRIN pages_per_range 32 keeps a 15-minute slice from covering a whole day
-- while the index stays much smaller than a second btree on created_ts.
-- sent_ts is not BRIN-indexed: the source file is not ordered by it.

CREATE INDEX orders_created_ts_brin
    ON drivee_data.orders USING brin (created_ts)
    WITH (pages_per_range = 32);

CREATE INDEX shifts_driver_start_idx
    ON drivee_data.shifts (driver_id, shift_start);

CREATE INDEX bids_driver_ts_idx
    ON drivee_data.bids (driver_id, bid_ts);

CREATE INDEX smart_notifications_driver_sent_idx
    ON drivee_data.smart_notifications (driver_id, sent_ts);
