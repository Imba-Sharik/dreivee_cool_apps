-- Column types follow the measured CSV profile.
-- No primary keys, foreign keys, or secondary indexes yet: those are added
-- after COPY. Historical maxima are not CHECK constraints.
-- SMALLINT is the storage type requested for values that fit; its ceiling
-- is 32767, which is wider than the observed data and is not a business limit.
-- Empty CSV fields become NULL. Zero and the zone value "other" stay as-is.

CREATE TABLE drivee_data.orders (
    order_id integer NOT NULL,
    created_ts timestamp WITHOUT time ZONE NOT NULL,
    from_zone text NOT NULL,
    to_zone text NOT NULL,
    trip_distance_m integer NOT NULL,
    trip_duration_s smallint NOT NULL,
    passenger_price smallint NOT NULL,
    recommended_price smallint,
    status text NOT NULL,
    final_price smallint,
    cancel_ts timestamp WITHOUT time ZONE
);

CREATE TABLE drivee_data.shifts (
    shift_id integer NOT NULL,
    driver_id smallint NOT NULL,
    shift_start timestamp WITHOUT time ZONE NOT NULL,
    shift_end timestamp WITHOUT time ZONE NOT NULL,
    rides smallint NOT NULL,
    earnings smallint NOT NULL
);

CREATE TABLE drivee_data.bids (
    order_id integer NOT NULL,
    driver_id smallint NOT NULL,
    shift_id integer NOT NULL,
    bid_ts timestamp WITHOUT time ZONE NOT NULL,
    source text NOT NULL,
    bid_price smallint NOT NULL,
    pickup_m smallint,
    pickup_s smallint,
    outcome text NOT NULL,
    accept_ts timestamp WITHOUT time ZONE,
    done_ts timestamp WITHOUT time ZONE
);

CREATE TABLE drivee_data.smart_notifications (
    shift_id integer NOT NULL,
    driver_id smallint NOT NULL,
    order_id integer NOT NULL,
    sent_ts timestamp WITHOUT time ZONE NOT NULL,
    reaction_ts timestamp WITHOUT time ZONE,
    status text NOT NULL,
    driver_zone text NOT NULL,
    price smallint NOT NULL,
    pickup_m smallint NOT NULL,
    wave smallint NOT NULL
);

CREATE TABLE drivee_data.zone_demand (
    zone text NOT NULL,
    slot_start timestamp WITHOUT time ZONE NOT NULL,
    orders smallint NOT NULL,
    rides smallint NOT NULL,
    cancelled_no_driver smallint NOT NULL,
    avg_passenger_price smallint,
    drivers_in_feed smallint NOT NULL,
    drivers_with_bids smallint NOT NULL
);

CREATE TABLE drivee_data.zone_distances (
    zone_a smallint NOT NULL,
    zone_b smallint NOT NULL,
    distance_km numeric(4, 2) NOT NULL
);

COMMENT ON COLUMN drivee_data.zone_distances.distance_km IS
    'Kilometres, two decimal places. Not converted to metres.';
COMMENT ON COLUMN drivee_data.orders.from_zone IS
    'Zone code as text, including the category other.';
COMMENT ON COLUMN drivee_data.orders.to_zone IS
    'Zone code as text, including the category other.';
COMMENT ON COLUMN drivee_data.zone_demand.zone IS
    'Zone code as text, including the category other.';
COMMENT ON COLUMN drivee_data.smart_notifications.driver_zone IS
    'Zone code as text, including the category other.';
