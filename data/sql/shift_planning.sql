-- Export with psql --csv. Only the date a cohort became available is retained.
-- The first notification within five minutes approximates the driver's starting zone.
WITH starts AS (
    SELECT s.shift_start, s.shift_end, s.earnings, n.driver_zone
    FROM drivee_data.shifts s
    JOIN LATERAL (
        SELECT driver_zone FROM drivee_data.smart_notifications
        WHERE shift_id = s.shift_id AND driver_id = s.driver_id
          AND sent_ts >= s.shift_start
          AND sent_ts < least(s.shift_end, s.shift_start + interval '5 minutes')
          AND driver_zone ~ '^[0-9]+$'
        ORDER BY sent_ts, order_id LIMIT 1
    ) n ON true
    WHERE s.shift_end >= s.shift_start + interval '1 hour' AND s.earnings IS NOT NULL
), hourly_demand AS (
    SELECT zone, date_trunc('hour', slot_start) AS slot, sum(orders) AS orders
    FROM drivee_data.zone_demand GROUP BY 1, 2 HAVING count(*) = 4
)
SELECT shift_end::date AS completed, shift_start::date AS started,
       extract(hour FROM shift_start)::int AS hour, driver_zone AS zone,
       string_agg(round(earnings * 3600.0 / extract(epoch FROM shift_end - shift_start))::text,
                  ' ' ORDER BY earnings * 3600.0 / extract(epoch FROM shift_end - shift_start)) AS hourly_rates,
       max(d.orders) AS typical_orders
FROM starts LEFT JOIN hourly_demand d ON d.zone = starts.driver_zone
    AND d.slot = date_trunc('hour', shift_start)
GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4;
