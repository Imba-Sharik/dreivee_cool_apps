-- Synthetic fixtures for the isolated drivee_qa PostgreSQL database.
INSERT INTO drivee_data.shifts (shift_id, driver_id, shift_start, shift_end, rides, earnings)
VALUES (900001, 32001, '2025-12-02 08:00:00', '2025-12-02 09:00:00', 2, 1234),
       (900002, 32002, '2025-12-02 08:00:00', '2025-12-02 09:00:00', 3, 4321);

INSERT INTO drivee_data.zone_demand
    (zone, slot_start, orders, rides, cancelled_no_driver, avg_passenger_price, drivers_in_feed, drivers_with_bids)
VALUES ('29', '2025-12-02 08:00:00', 8, 3, 1, 500, 4, 2),
       ('29', '2025-12-02 08:30:00', 12, 4, 1, 510, 5, 3);
