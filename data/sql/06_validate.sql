-- Post-load checks. Raises on a wrong row count or a broken parent link.
-- Does not insert, update, or delete. Expected counts are from the CSV profile
-- and the exact key pass, not a new scan of the files.

DO $$
DECLARE
    actual bigint;
BEGIN
    SELECT count(*) INTO actual FROM drivee_data.orders;
    IF actual <> 1532344 THEN
        RAISE EXCEPTION 'orders row count %, expected 1532344', actual;
    END IF;
    SELECT count(*) INTO actual FROM drivee_data.shifts;
    IF actual <> 35705 THEN
        RAISE EXCEPTION 'shifts row count %, expected 35705', actual;
    END IF;
    SELECT count(*) INTO actual FROM drivee_data.bids;
    IF actual <> 459226 THEN
        RAISE EXCEPTION 'bids row count %, expected 459226', actual;
    END IF;
    SELECT count(*) INTO actual FROM drivee_data.smart_notifications;
    IF actual <> 1187661 THEN
        RAISE EXCEPTION 'smart_notifications row count %, expected 1187661', actual;
    END IF;
    SELECT count(*) INTO actual FROM drivee_data.zone_demand;
    IF actual <> 58020 THEN
        RAISE EXCEPTION 'zone_demand row count %, expected 58020', actual;
    END IF;
    SELECT count(*) INTO actual FROM drivee_data.zone_distances;
    IF actual <> 3249 THEN
        RAISE EXCEPTION 'zone_distances row count %, expected 3249', actual;
    END IF;

    SELECT count(*) INTO actual
    FROM drivee_data.bids AS child
    LEFT JOIN drivee_data.orders AS parent ON parent.order_id = child.order_id
    WHERE parent.order_id IS NULL;
    IF actual <> 0 THEN
        RAISE EXCEPTION 'bids without an order: %', actual;
    END IF;

    SELECT count(*) INTO actual
    FROM drivee_data.bids AS child
    LEFT JOIN drivee_data.shifts AS parent ON parent.shift_id = child.shift_id
    WHERE parent.shift_id IS NULL;
    IF actual <> 0 THEN
        RAISE EXCEPTION 'bids without a shift: %', actual;
    END IF;

    SELECT count(*) INTO actual
    FROM drivee_data.smart_notifications AS child
    LEFT JOIN drivee_data.orders AS parent ON parent.order_id = child.order_id
    WHERE parent.order_id IS NULL;
    IF actual <> 0 THEN
        RAISE EXCEPTION 'notifications without an order: %', actual;
    END IF;

    SELECT count(*) INTO actual
    FROM drivee_data.smart_notifications AS child
    LEFT JOIN drivee_data.shifts AS parent ON parent.shift_id = child.shift_id
    WHERE parent.shift_id IS NULL;
    IF actual <> 0 THEN
        RAISE EXCEPTION 'notifications without a shift: %', actual;
    END IF;
END $$;
