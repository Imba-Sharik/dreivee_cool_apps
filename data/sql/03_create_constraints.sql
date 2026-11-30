-- Run after a successful COPY and before secondary indexes.
-- Fails if a key is not unique or a child row has no parent.
-- Does not delete existing rows.
-- ON DELETE / ON UPDATE are NO ACTION: loading history must not cascade.
-- sent_ts >= shift_start is intentionally absent: 1274 source rows violate it.
-- driver_id is not a foreign key: there is no driver table.
-- Zone text is not a foreign key: zone_distances has no row for "other".

ALTER TABLE drivee_data.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (order_id);

ALTER TABLE drivee_data.shifts
    ADD CONSTRAINT shifts_pkey PRIMARY KEY (shift_id);

ALTER TABLE drivee_data.shifts
    ADD CONSTRAINT shifts_end_after_start CHECK (shift_end >= shift_start);

ALTER TABLE drivee_data.bids
    ADD CONSTRAINT bids_pkey PRIMARY KEY (order_id, driver_id, bid_ts);

ALTER TABLE drivee_data.smart_notifications
    ADD CONSTRAINT smart_notifications_pkey PRIMARY KEY (shift_id, order_id, sent_ts);

ALTER TABLE drivee_data.zone_demand
    ADD CONSTRAINT zone_demand_pkey PRIMARY KEY (zone, slot_start);

ALTER TABLE drivee_data.zone_distances
    ADD CONSTRAINT zone_distances_pkey PRIMARY KEY (zone_a, zone_b);

ALTER TABLE drivee_data.bids
    ADD CONSTRAINT bids_order_id_fkey
    FOREIGN KEY (order_id) REFERENCES drivee_data.orders (order_id)
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;

ALTER TABLE drivee_data.bids
    ADD CONSTRAINT bids_shift_id_fkey
    FOREIGN KEY (shift_id) REFERENCES drivee_data.shifts (shift_id)
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;

ALTER TABLE drivee_data.smart_notifications
    ADD CONSTRAINT smart_notifications_order_id_fkey
    FOREIGN KEY (order_id) REFERENCES drivee_data.orders (order_id)
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;

ALTER TABLE drivee_data.smart_notifications
    ADD CONSTRAINT smart_notifications_shift_id_fkey
    FOREIGN KEY (shift_id) REFERENCES drivee_data.shifts (shift_id)
    ON UPDATE NO ACTION
    ON DELETE NO ACTION;
