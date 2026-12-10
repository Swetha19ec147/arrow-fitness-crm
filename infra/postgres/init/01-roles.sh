#!/bin/bash
# Runs once when the database volume is first created.
# arrow_owner (POSTGRES_USER) owns the tables and runs migrations; arrow_app is what the API uses,
# and Row-Level Security applies to it because it does not own the tables.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-SQL
  CREATE ROLE arrow_app LOGIN PASSWORD '${ARROW_APP_PASSWORD}' NOSUPERUSER NOBYPASSRLS;
  GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO arrow_app;
  GRANT USAGE ON SCHEMA public TO arrow_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE ${POSTGRES_USER} IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO arrow_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE ${POSTGRES_USER} IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO arrow_app;
SQL

