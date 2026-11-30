-- Guards only. This file does not contain COPY FROM STDIN.
-- Running it with psql -f refuses to append when any of the six tables
-- already has a row. It does not truncate and does not drop tables.
--
-- Feed each CSV through the container stdin. data/ is not mounted, and the
-- postgres port stays unpublished. One invocation per file, parents first.
-- Replace the compose project directory with the Linux checkout when deploying.
-- The database role and name are the existing drivee / drivee values.
--
--   docker compose exec -T postgres \
--     psql -U drivee -d drivee -v ON_ERROR_STOP=1 \
--     -c "COPY drivee_data.shifts (shift_id, driver_id, shift_start, shift_end, rides, earnings) FROM STDIN WITH (FORMAT csv, HEADER true)" \
--     < data/shifts.csv
--
--   docker compose exec -T postgres \
--     psql -U drivee -d drivee -v ON_ERROR_STOP=1 \
--     -c "COPY drivee_data.orders (order_id, created_ts, from_zone, to_zone, trip_distance_m, trip_duration_s, passenger_price, recommended_price, status, final_price, cancel_ts) FROM STDIN WITH (FORMAT csv, HEADER true)" \
--     < data/orders.csv
--
--   docker compose exec -T postgres \
--     psql -U drivee -d drivee -v ON_ERROR_STOP=1 \
--     -c "COPY drivee_data.zone_distances (zone_a, zone_b, distance_km) FROM STDIN WITH (FORMAT csv, HEADER true)" \
--     < data/zone_distances.csv
--
--   docker compose exec -T postgres \
--     psql -U drivee -d drivee -v ON_ERROR_STOP=1 \
--     -c "COPY drivee_data.zone_demand (zone, slot_start, orders, rides, cancelled_no_driver, avg_passenger_price, drivers_in_feed, drivers_with_bids) FROM STDIN WITH (FORMAT csv, HEADER true)" \
--     < data/zone_demand.csv
--
--   docker compose exec -T postgres \
--     psql -U drivee -d drivee -v ON_ERROR_STOP=1 \
--     -c "COPY drivee_data.bids (order_id, driver_id, shift_id, bid_ts, source, bid_price, pickup_m, pickup_s, outcome, accept_ts, done_ts) FROM STDIN WITH (FORMAT csv, HEADER true)" \
--     < data/bids.csv
--
--   docker compose exec -T postgres \
--     psql -U drivee -d drivee -v ON_ERROR_STOP=1 \
--     -c "COPY drivee_data.smart_notifications (shift_id, driver_id, order_id, sent_ts, reaction_ts, status, driver_zone, price, pickup_m, wave) FROM STDIN WITH (FORMAT csv, HEADER true)" \
--     < data/smart_notifications.csv
--
-- Each COPY is its own transaction. A broken stream rolls that statement back
-- and leaves the other tables as they were. Run this guard again before a
-- retry: a table that already received a committed COPY will not be appended.
-- To reload one table, truncate that table explicitly in a separate reviewed
-- statement, then copy it again. Do not script that truncate here.
--
-- Empty unquoted CSV fields load as NULL. "other", 0, and 0.0 are values.
-- Do not convert these files with Pandas, Polars, or PyArrow.

DO $$
DECLARE
    existing text;
BEGIN
    SELECT string_agg(rel, ', ' ORDER BY rel) INTO existing
    FROM (
        SELECT 'orders' AS rel WHERE EXISTS (SELECT 1 FROM drivee_data.orders LIMIT 1)
        UNION ALL
        SELECT 'shifts' WHERE EXISTS (SELECT 1 FROM drivee_data.shifts LIMIT 1)
        UNION ALL
        SELECT 'bids' WHERE EXISTS (SELECT 1 FROM drivee_data.bids LIMIT 1)
        UNION ALL
        SELECT 'smart_notifications' WHERE EXISTS (SELECT 1 FROM drivee_data.smart_notifications LIMIT 1)
        UNION ALL
        SELECT 'zone_demand' WHERE EXISTS (SELECT 1 FROM drivee_data.zone_demand LIMIT 1)
        UNION ALL
        SELECT 'zone_distances' WHERE EXISTS (SELECT 1 FROM drivee_data.zone_distances LIMIT 1)
    ) AS present;
    IF existing IS NOT NULL THEN
        RAISE EXCEPTION 'refusing to append; rows already present in: %', existing;
    END IF;
END $$;
