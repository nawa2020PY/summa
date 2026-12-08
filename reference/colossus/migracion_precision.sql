ALTER TABLE monedas ADD COLUMN IF NOT EXISTS decimales smallint CHECK (decimales BETWEEN 0 AND 2);
UPDATE monedas SET decimales=CASE WHEN codigo='PYG' THEN 0 ELSE 2 END WHERE decimales IS NULL;
ALTER TABLE monedas ALTER COLUMN decimales SET DEFAULT 2, ALTER COLUMN decimales SET NOT NULL;

CREATE TABLE IF NOT EXISTS unidades_medida (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo text NOT NULL UNIQUE,
    descripcion text NOT NULL,
    decimales smallint NOT NULL DEFAULT 3 CHECK (decimales BETWEEN 0 AND 3),
    activo boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1,
    creado_en timestamptz, creado_por text, editado_en timestamptz, editado_por text,
    inactivado_en timestamptz, inactivado_por text
);
INSERT INTO unidades_medida(codigo,descripcion)
SELECT unidad, CASE WHEN unidad='UN' THEN 'Unidad' ELSE unidad END
FROM (SELECT 'UN' unidad UNION SELECT unidad FROM articulos UNION SELECT unidad FROM documento_articulos
      UNION SELECT unidad FROM conteo_articulos UNION SELECT unidad FROM documentos_stock_detalle) AS units
ON CONFLICT(codigo) DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='articulos'::regclass AND conname='articulos_unidad_fk') THEN
        ALTER TABLE articulos ADD CONSTRAINT articulos_unidad_fk FOREIGN KEY(unidad) REFERENCES unidades_medida(codigo);
    END IF;
END $$;
