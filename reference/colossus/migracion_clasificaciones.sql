CREATE TABLE IF NOT EXISTS grupos_articulos (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo text NOT NULL UNIQUE CHECK (btrim(codigo) <> ''),
    descripcion text NOT NULL CHECK (btrim(descripcion) <> ''),
    activo boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text,
    editado_en timestamptz,
    editado_por text,
    inactivado_en timestamptz,
    inactivado_por text
);

CREATE TABLE IF NOT EXISTS tipos_clasificacion (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo bigint GENERATED ALWAYS AS (id) STORED UNIQUE,
    descripcion text NOT NULL CHECK (btrim(descripcion) <> ''),
    activo boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text,
    editado_en timestamptz,
    editado_por text,
    inactivado_en timestamptz,
    inactivado_por text
);

CREATE TABLE IF NOT EXISTS clasificaciones (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo text NOT NULL UNIQUE CHECK (btrim(codigo) <> ''),
    descripcion text NOT NULL CHECK (btrim(descripcion) <> ''),
    padre bigint,
    tipo_clasificacion bigint NOT NULL REFERENCES tipos_clasificacion(id),
    version integer NOT NULL DEFAULT 1,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text,
    editado_en timestamptz,
    editado_por text,
    inactivado_en timestamptz,
    inactivado_por text,
    UNIQUE (id,tipo_clasificacion),
    CHECK (padre IS DISTINCT FROM id),
    FOREIGN KEY (padre,tipo_clasificacion) REFERENCES clasificaciones(id,tipo_clasificacion)
);
CREATE INDEX IF NOT EXISTS clasificaciones_padre_idx ON clasificaciones(padre,tipo_clasificacion);

CREATE OR REPLACE FUNCTION validar_arbol_clasificaciones() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.padre IS NULL THEN RETURN NEW; END IF;
    IF EXISTS (
        WITH RECURSIVE ancestros(id,padre) AS (
            SELECT id,padre FROM clasificaciones WHERE id=NEW.padre
            UNION
            SELECT c.id,c.padre FROM clasificaciones c JOIN ancestros a ON c.id=a.padre
        )
        SELECT 1 FROM ancestros WHERE id=NEW.id
    ) THEN
        RAISE EXCEPTION 'La clasificación no puede quedar debajo de sí misma ni de una descendiente.';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS validar_arbol_clasificaciones ON clasificaciones;
CREATE TRIGGER validar_arbol_clasificaciones BEFORE INSERT OR UPDATE OF padre ON clasificaciones
    FOR EACH ROW EXECUTE FUNCTION validar_arbol_clasificaciones();
