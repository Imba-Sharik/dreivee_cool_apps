-- Isolated schema in the existing database "drivee".
-- Does not change search_path, public, or Django-managed tables.

CREATE SCHEMA IF NOT EXISTS drivee_data;

COMMENT ON SCHEMA drivee_data IS
    'Historical tables loaded from the six small Drivee CSV files. '
    'Query them with schema-qualified names. Do not add drivee_data to the backend search_path. '
    'feed_snapshots stays in Parquet and is not stored here.';
