CREATE TABLE IF NOT EXISTS recibos_venta (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES empresas(id),
 fecha date NOT NULL, sucursal bigint NOT NULL REFERENCES sucursales(id),
 cliente bigint NOT NULL REFERENCES clientes(id), moneda bigint NOT NULL REFERENCES monedas(id),
 referencia text, factura bigint NOT NULL REFERENCES documentos(id),
 tipo_pago bigint NOT NULL REFERENCES tipos_pago(id), importe numeric NOT NULL CHECK (importe>0),
 referencia_pago text, cheque bigint REFERENCES cheques_clientes(id),
 cuenta_cobrar bigint NOT NULL REFERENCES cuentas_contables(id),
 estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobado','anulado')),
 creado_en timestamptz NOT NULL DEFAULT now(), creado_por text NOT NULL,
 actualizado_en timestamptz, actualizado_por text, tasa_local numeric, tasa_secundaria numeric
);
ALTER TABLE recibos_venta ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON recibos_venta;
CREATE POLICY nawa_empresa ON recibos_venta TO nawa_operativo USING (empresa_id=public.nawa_empresa());
GRANT SELECT,INSERT,UPDATE,DELETE ON recibos_venta TO nawa_operativo;
GRANT USAGE ON SEQUENCE recibos_venta_id_seq TO nawa_operativo;
CREATE UNIQUE INDEX IF NOT EXISTS recibos_venta_cheque ON recibos_venta(cheque) WHERE estado<>'anulado' AND cheque IS NOT NULL;
INSERT INTO registros_transaccionales(codigo,nombre) VALUES ('RV','Recibo de venta') ON CONFLICT DO NOTHING;

ALTER TABLE recibos_venta ADD COLUMN IF NOT EXISTS aplicaciones jsonb,
 ADD COLUMN IF NOT EXISTS pagos jsonb, ADD COLUMN IF NOT EXISTS cobrador text,
 ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1,
 ALTER COLUMN factura DROP NOT NULL, ALTER COLUMN tipo_pago DROP NOT NULL,
 ALTER COLUMN cuenta_cobrar DROP NOT NULL;
UPDATE recibos_venta SET aplicaciones=jsonb_build_array(jsonb_build_object(
 'factura',factura,'cuota',null,'aplicado',importe::text,'cobrado',importe::text)),
 pagos=jsonb_build_array(jsonb_build_object('tipo_pago',tipo_pago,'importe',importe::text,
 'referencia',referencia_pago,'cheque',cheque)), cobrador=creado_por
WHERE aplicaciones IS NULL AND factura IS NOT NULL;
CREATE TABLE IF NOT EXISTS recibos_cheques (
 cheque bigint PRIMARY KEY REFERENCES cheques_clientes(id),
 recibo bigint NOT NULL REFERENCES recibos_venta(id) ON DELETE CASCADE
);
INSERT INTO recibos_cheques(cheque,recibo) SELECT cheque,id FROM recibos_venta
 WHERE cheque IS NOT NULL AND estado<>'anulado' ON CONFLICT DO NOTHING;
ALTER TABLE recibos_cheques ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON recibos_cheques;
CREATE POLICY nawa_empresa ON recibos_cheques TO nawa_operativo
 USING (EXISTS(SELECT 1 FROM recibos_venta r WHERE r.id=recibo));
GRANT SELECT, INSERT, DELETE ON recibos_cheques TO nawa_operativo;
