-- Vales de compras (propios / terceros / descuentos). Tipos fijos en código, sin tabla de tipos.
ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS venta_grupo_vales_compras bigint,
    ADD COLUMN IF NOT EXISTS venta_grupo_emisores_vales bigint;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.opciones'::regclass
          AND conname = 'opciones_venta_grupo_vales_compras_fk'
    ) THEN
        ALTER TABLE public.opciones
            ADD CONSTRAINT opciones_venta_grupo_vales_compras_fk
            FOREIGN KEY (empresa_id, venta_grupo_vales_compras)
            REFERENCES public.grupos_articulos(empresa_id, id);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.opciones'::regclass
          AND conname = 'opciones_venta_grupo_emisores_vales_fk'
    ) THEN
        ALTER TABLE public.opciones
            ADD CONSTRAINT opciones_venta_grupo_emisores_vales_fk
            FOREIGN KEY (empresa_id, venta_grupo_emisores_vales)
            REFERENCES public.grupos_clientes(empresa_id, id);
    END IF;
END $$;

COMMENT ON COLUMN public.opciones.venta_grupo_vales_compras IS
    'Grupo de artículos cuyas ventas emiten vales de compras propios al aprobar la factura.';
COMMENT ON COLUMN public.opciones.venta_grupo_emisores_vales IS
    'Grupo de clientes emisores/asociaciones para vales de compras de terceros.';

CREATE TABLE IF NOT EXISTS public.vales (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    numero bigint NOT NULL,
    tipo text NOT NULL CHECK (tipo IN ('compras_propios', 'compras_terceros', 'descuentos')),
    estado text NOT NULL DEFAULT 'Emitido'
        CHECK (estado IN ('Registrado', 'Emitido', 'Canjeado', 'Anulado')),
    fecha_emision date NOT NULL DEFAULT CURRENT_DATE,
    validez_desde date NOT NULL,
    validez_hasta date NOT NULL,
    monto numeric(18, 2) NOT NULL CHECK (monto > 0),
    moneda bigint NOT NULL REFERENCES public.monedas(id),
    beneficiario text NOT NULL CHECK (btrim(beneficiario) <> ''),
    cliente bigint,
    emisor bigint,
    origen_tipo text NOT NULL DEFAULT 'Factura',
    origen_documento bigint,
    origen_numero_interno text,
    articulo bigint,
    sucursal bigint,
    caja bigint,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text,
    UNIQUE (empresa_id, id),
    UNIQUE (empresa_id, numero),
    CHECK (validez_hasta >= validez_desde),
    FOREIGN KEY (empresa_id, cliente) REFERENCES public.clientes(empresa_id, id),
    FOREIGN KEY (empresa_id, emisor) REFERENCES public.clientes(empresa_id, id),
    FOREIGN KEY (empresa_id, articulo) REFERENCES public.articulos(empresa_id, id)
);

ALTER TABLE public.documento_articulos
    ADD COLUMN IF NOT EXISTS vale_beneficiario text;

COMMENT ON COLUMN public.documento_articulos.vale_beneficiario IS
    'Beneficiario del vale cuando la línea es un artículo del grupo de vales de compras.';

CREATE INDEX IF NOT EXISTS vales_origen_documento_idx ON public.vales (origen_documento);
CREATE INDEX IF NOT EXISTS vales_estado_idx ON public.vales (empresa_id, estado);

ALTER TABLE public.vales ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.vales;
CREATE POLICY nawa_empresa ON public.vales TO nawa_operativo
    USING (empresa_id = public.nawa_empresa());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vales TO nawa_operativo;
GRANT USAGE ON SEQUENCE public.vales_id_seq TO nawa_operativo;
