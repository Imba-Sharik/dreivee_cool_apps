-- Refresh planner statistics after COPY and index creation.
-- Does not rewrite tables and does not touch the public schema.

ANALYZE drivee_data.orders;
ANALYZE drivee_data.shifts;
ANALYZE drivee_data.bids;
ANALYZE drivee_data.smart_notifications;
ANALYZE drivee_data.zone_demand;
ANALYZE drivee_data.zone_distances;
