CREATE TABLE IF NOT EXISTS public.pagos_proveedores (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    fecha date NOT NULL,
    sucursal bigint NOT NULL REFERENCES public.sucursales(id),
    proveedor bigint NOT NULL REFERENCES public.proveedores(id),
    moneda bigint NOT NULL REFERENCES public.monedas(id),
    referencia text,
    importe numeric NOT NULL CHECK (importe > 0),
    aplicaciones jsonb NOT NULL CHECK (jsonb_typeof(aplicaciones) = 'array'),
    pagos jsonb NOT NULL CHECK (jsonb_typeof(pagos) = 'array'),
    tasa_local numeric NOT NULL CHECK (tasa_local > 0),
    tasa_secundaria numeric NOT NULL CHECK (tasa_secundaria > 0),
    estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobado','anulado')),
    pagador text NOT NULL,
    version bigint NOT NULL DEFAULT 1,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text NOT NULL,
    actualizado_en timestamptz,
    actualizado_por text
);

CREATE INDEX IF NOT EXISTS pagos_proveedores_aprobados_idx
    ON public.pagos_proveedores (empresa_id, proveedor) WHERE estado='aprobado';
ALTER TABLE public.pagos_proveedores ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.pagos_proveedores;
CREATE POLICY nawa_empresa ON public.pagos_proveedores TO nawa_operativo
    USING (empresa_id=public.nawa_empresa()) WITH CHECK (empresa_id=public.nawa_empresa());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pagos_proveedores TO nawa_operativo;
GRANT USAGE ON SEQUENCE public.pagos_proveedores_id_seq TO nawa_operativo;
INSERT INTO public.registros_transaccionales (codigo,nombre)
VALUES ('PP','Pago a proveedor') ON CONFLICT (codigo) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.pagos_proveedores_cheques (
    cheque bigint PRIMARY KEY REFERENCES public.cheques_propios(id),
    pago bigint NOT NULL REFERENCES public.pagos_proveedores(id) ON DELETE CASCADE
);
ALTER TABLE public.pagos_proveedores_cheques ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.pagos_proveedores_cheques;
CREATE POLICY nawa_empresa ON public.pagos_proveedores_cheques TO nawa_operativo
    USING (EXISTS (SELECT 1 FROM public.pagos_proveedores WHERE id=pago))
    WITH CHECK (EXISTS (
        SELECT 1 FROM public.pagos_proveedores p
        JOIN public.cheques_propios c ON c.empresa_id=p.empresa_id
        WHERE p.id=pago AND c.id=cheque
    ));
GRANT SELECT, INSERT, DELETE ON public.pagos_proveedores_cheques TO nawa_operativo;
