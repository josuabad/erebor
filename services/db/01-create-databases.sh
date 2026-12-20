#!/bin/sh
# Runs once, when the data volume is empty. Each microservice owns its own database and role.
set -eu

create() {
  role="$1"; password="$2"; database="$3"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
       -v role="$role" -v password="$password" -v database="$database" <<'SQL'
CREATE ROLE :"role" LOGIN PASSWORD :'password';
CREATE DATABASE :"database" OWNER :"role";
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
SQL
}

create erebor_auth "$AUTH_DB_PASSWORD" erebor_auth
create erebor_portfolio "$PORTFOLIO_DB_PASSWORD" erebor_portfolio
