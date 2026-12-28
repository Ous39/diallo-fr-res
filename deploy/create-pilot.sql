-- Run with psql on a fresh, dedicated PostgreSQL instance as its administrator.
\set ON_ERROR_STOP on
\getenv setup_password DIALLO_SETUP_PASSWORD
\getenv app_password DIALLO_APP_PASSWORD
SELECT NOT EXISTS (SELECT FROM pg_database WHERE datname='diallo_freres_db')
  AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname IN ('diallo_schema','diallo_pos_app')) AS empty_target \gset
\if :empty_target
\else
  \echo 'Refusing to reuse a database or role. Inspect the target first.'
  \quit 3
\endif
BEGIN;
CREATE ROLE diallo_schema LOGIN PASSWORD :'setup_password';
CREATE ROLE diallo_pos_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'app_password';
COMMIT;
CREATE DATABASE diallo_freres_db OWNER diallo_schema;
REVOKE ALL ON DATABASE diallo_freres_db FROM PUBLIC;
GRANT CONNECT ON DATABASE diallo_freres_db TO diallo_pos_app;
\connect diallo_freres_db
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO diallo_pos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE diallo_schema IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO diallo_pos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE diallo_schema IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO diallo_pos_app;
