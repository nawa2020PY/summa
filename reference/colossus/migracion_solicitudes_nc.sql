CREATE TABLE IF NOT EXISTS public.solicitudes_nc_proveedor (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa(),
    proveedor bigint NOT NULL REFERENCES public.proveedores(id),
    motivo text NOT NULL CHECK (btrim(motivo)<>''),
    creado_por bigint NOT NULL REFERENCES public.usuarios(id),
    creado_en timestamptz NOT NULL DEFAULT now(),
    rechazo text,
    rechazado_por bigint REFERENCES public.usuarios(id),
    rechazado_en timestamptz,
    UNIQUE (empresa_id,id)
);
ALTER TABLE public.solicitudes_nc_proveedor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.solicitudes_nc_proveedor FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.solicitudes_nc_proveedor;
CREATE POLICY nawa_empresa ON public.solicitudes_nc_proveedor TO nawa_operativo
    USING (empresa_id=public.nawa_empresa());
GRANT SELECT, INSERT, UPDATE ON public.solicitudes_nc_proveedor TO nawa_operativo;
GRANT USAGE ON SEQUENCE public.solicitudes_nc_proveedor_id_seq TO nawa_operativo;
ALTER TABLE public.documentos ADD COLUMN IF NOT EXISTS solicitud_nc_proveedor bigint;
ALTER TABLE public.documento_articulos
    ADD COLUMN IF NOT EXISTS cuenta_puente_devolucion bigint,
    ADD COLUMN IF NOT EXISTS inventario_devolucion bigint,
    ADD COLUMN IF NOT EXISTS costo_total_devolucion numeric(24,8),
    ADD COLUMN IF NOT EXISTS neto_devolucion numeric(24,8),
    ADD COLUMN IF NOT EXISTS diferencia_devolucion bigint;
ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS cuenta_control_devoluciones bigint,
    ADD COLUMN IF NOT EXISTS cuenta_diferencia_devoluciones bigint;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documentos_solicitud_nc_proveedor_fk'
        AND conrelid='public.documentos'::regclass) THEN
        ALTER TABLE public.documentos ADD CONSTRAINT documentos_solicitud_nc_proveedor_fk
            FOREIGN KEY (empresa_id,solicitud_nc_proveedor) REFERENCES public.solicitudes_nc_proveedor(empresa_id,id);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS documentos_solicitud_nc_proveedor_idx ON public.documentos(solicitud_nc_proveedor)
    WHERE solicitud_nc_proveedor IS NOT NULL;
