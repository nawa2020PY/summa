CREATE TABLE IF NOT EXISTS public.cambios_divisas (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa bigint NOT NULL REFERENCES public.empresas(id),
    fecha date NOT NULL,
    sucursal bigint NOT NULL REFERENCES public.sucursales(id),
    forma_entrega bigint NOT NULL REFERENCES public.tipos_pago(id),
    forma_recibe bigint NOT NULL REFERENCES public.tipos_pago(id),
    moneda_entrega bigint NOT NULL REFERENCES public.monedas(id),
    moneda_recibe bigint NOT NULL REFERENCES public.monedas(id),
    entregado numeric NOT NULL CHECK (entregado>0),
    recibido numeric NOT NULL CHECK (recibido>0),
    valor_local numeric NOT NULL CHECK (valor_local>0),
    cotizacion numeric GENERATED ALWAYS AS (entregado/recibido) STORED,
    comision numeric NOT NULL CHECK (comision>=0),
    concepto bigint REFERENCES public.conceptos_financieros(id),
    referencia text,
    creado_por text NOT NULL,
    creado_en timestamptz NOT NULL DEFAULT now(),
    CHECK (moneda_entrega<>moneda_recibe),
    CHECK ((comision>0)=(concepto IS NOT NULL))
);
ALTER TABLE public.cambios_divisas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.cambios_divisas;
CREATE POLICY nawa_empresa ON public.cambios_divisas TO nawa_operativo
    USING (empresa=public.nawa_empresa()) WITH CHECK (empresa=public.nawa_empresa());
GRANT SELECT, INSERT ON public.cambios_divisas TO nawa_operativo;
GRANT USAGE ON SEQUENCE public.cambios_divisas_id_seq TO nawa_operativo;
INSERT INTO public.registros_transaccionales(codigo,nombre)
VALUES ('CD','Cambio de divisas') ON CONFLICT (codigo) DO NOTHING;

ALTER TABLE public.cambios_divisas ADD COLUMN IF NOT EXISTS estado text NOT NULL DEFAULT 'aprobado'
    CHECK (estado IN ('pendiente','aprobado','anulado')),
    ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.cambios_divisas ALTER COLUMN estado SET DEFAULT 'pendiente';
GRANT UPDATE ON public.cambios_divisas TO nawa_operativo;
GRANT DELETE ON public.cambios_divisas TO nawa_operativo;

ALTER TABLE public.cambios_divisas
    ADD COLUMN IF NOT EXISTS tasa_local numeric,
    ADD COLUMN IF NOT EXISTS tasa_secundaria numeric;
