CREATE TABLE IF NOT EXISTS canales_venta (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES empresas(id),
 codigo text NOT NULL, nombre text NOT NULL, activo boolean NOT NULL DEFAULT true,
 ceco_costo_ventas bigint REFERENCES centros_costos(id),
 version bigint NOT NULL DEFAULT 1, creado_en timestamptz DEFAULT now(), creado_por text,
 editado_en timestamptz, editado_por text, inactivado_en timestamptz, inactivado_por text,
 UNIQUE(empresa_id,codigo)
);
ALTER TABLE canales_venta ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON canales_venta;
CREATE POLICY nawa_empresa ON canales_venta TO nawa_operativo USING (empresa_id=public.nawa_empresa());
GRANT SELECT,INSERT,UPDATE,DELETE ON canales_venta TO nawa_operativo;
GRANT USAGE ON SEQUENCE canales_venta_id_seq TO nawa_operativo;
ALTER TABLE computadoras ADD COLUMN IF NOT EXISTS canal_venta bigint REFERENCES canales_venta(id);
ALTER TABLE sucursales ADD COLUMN IF NOT EXISTS canal_venta bigint REFERENCES canales_venta(id),
 ADD COLUMN IF NOT EXISTS ceco_costo_ventas bigint REFERENCES centros_costos(id);
ALTER TABLE opciones ADD COLUMN IF NOT EXISTS canal_venta bigint REFERENCES canales_venta(id),
 ADD COLUMN IF NOT EXISTS criterio_ceco_ventas text NOT NULL DEFAULT 'respaldo'
 CHECK (criterio_ceco_ventas IN ('sucursal','canal','respaldo'));
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS canal_venta bigint REFERENCES canales_venta(id),
 ADD COLUMN IF NOT EXISTS ceco_costo_ventas bigint REFERENCES centros_costos(id);
