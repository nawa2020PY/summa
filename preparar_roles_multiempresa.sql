-- Ejecutar con la cuenta administradora de PostgreSQL.
-- Sustituir pos_nawa por el usuario real de DATABASE_URL si es distinto.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='nawa_operativo') THEN
        CREATE ROLE nawa_operativo NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
    END IF;
END $$;

GRANT nawa_operativo TO pos_nawa, pos_nawa_web WITH INHERIT FALSE, SET TRUE;
