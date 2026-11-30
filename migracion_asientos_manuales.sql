CREATE TABLE IF NOT EXISTS public.secuencias_asientos (
    empresa_id bigint PRIMARY KEY DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    ultimo bigint NOT NULL CHECK (ultimo>0)
);
CREATE TABLE IF NOT EXISTS public.asientos_contables (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    numero bigint,
    fecha date NOT NULL,
    hora time NOT NULL DEFAULT localtime,
    sucursal bigint NOT NULL,
    transaccion_origen text NOT NULL DEFAULT 'AM' REFERENCES public.registros_transaccionales(codigo),
    numero_origen bigint,
    comentario text NOT NULL,
    referencia text,
    moneda_principal bigint NOT NULL REFERENCES public.monedas(id),
    moneda_secundaria bigint NOT NULL REFERENCES public.monedas(id),
    moneda_origen bigint NOT NULL REFERENCES public.monedas(id),
    tasa_secundaria numeric(20,8) NOT NULL CHECK (tasa_secundaria>0),
    tasa_origen numeric(20,8) NOT NULL CHECK (tasa_origen>0),
    estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobado','registrado','anulado')),
    version integer NOT NULL DEFAULT 1,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text NOT NULL,
    editado_en timestamptz,
    editado_por text,
    aprobado_en timestamptz,
    aprobado_por text,
    desaprobado_en timestamptz,
    desaprobado_por text,
    registrado_en timestamptz,
    registrado_por text,
    anulado_en timestamptz,
    anulado_por text,
    reversa_de bigint,
    UNIQUE (empresa_id,id),
    UNIQUE (empresa_id,numero),
    UNIQUE (empresa_id,transaccion_origen,numero_origen),
    FOREIGN KEY (empresa_id,reversa_de) REFERENCES public.asientos_contables(empresa_id,id),
    FOREIGN KEY (empresa_id,sucursal) REFERENCES public.sucursales(empresa,id),
    CHECK (moneda_principal<>moneda_secundaria),
    CHECK (moneda_origen<>moneda_principal OR tasa_origen=1),
    CHECK (moneda_origen<>moneda_secundaria OR tasa_origen=tasa_secundaria),
    CHECK (estado NOT IN ('aprobado','registrado') OR numero IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS asientos_contraasiento_vigente
    ON public.asientos_contables(empresa_id,reversa_de) WHERE reversa_de IS NOT NULL AND estado<>'anulado';

CREATE TABLE IF NOT EXISTS public.asiento_partidas (
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa(),
    asiento bigint NOT NULL,
    linea integer NOT NULL CHECK (linea>0),
    cuenta bigint NOT NULL,
    comentario text,
    centro_costo bigint,
    centro_beneficio bigint,
    cliente bigint,
    proveedor bigint,
    codigo_conciliacion text,
    base smallint NOT NULL CHECK (base IN (1,2)),
    debe_principal numeric(24,4) NOT NULL CHECK (debe_principal>=0),
    haber_principal numeric(24,4) NOT NULL CHECK (haber_principal>=0),
    debe_secundaria numeric(24,4) NOT NULL CHECK (debe_secundaria>=0),
    haber_secundaria numeric(24,4) NOT NULL CHECK (haber_secundaria>=0),
    PRIMARY KEY (empresa_id,asiento,linea),
    FOREIGN KEY (empresa_id,asiento) REFERENCES public.asientos_contables(empresa_id,id) ON DELETE CASCADE,
    FOREIGN KEY (empresa_id,cuenta) REFERENCES public.cuentas_contables(empresa_id,id),
    FOREIGN KEY (empresa_id,centro_costo) REFERENCES public.centros_costos(empresa_id,id),
    FOREIGN KEY (empresa_id,centro_beneficio) REFERENCES public.centros_beneficios(empresa_id,id),
    FOREIGN KEY (empresa_id,cliente) REFERENCES public.clientes(empresa_id,id),
    FOREIGN KEY (empresa_id,proveedor) REFERENCES public.proveedores(empresa_id,id),
    CHECK (cliente IS NULL OR proveedor IS NULL),
    CHECK ((debe_principal>0 OR debe_secundaria>0) <> (haber_principal>0 OR haber_secundaria>0))
);

DO $$
DECLARE tabla text;
BEGIN
    FOREACH tabla IN ARRAY ARRAY['secuencias_asientos','asientos_contables','asiento_partidas'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tabla);
        EXECUTE format('DROP POLICY IF EXISTS nawa_empresa ON public.%I',tabla);
        EXECUTE format('CREATE POLICY nawa_empresa ON public.%I TO nawa_operativo USING (empresa_id=public.nawa_empresa())',tabla);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO nawa_operativo',tabla);
    END LOOP;
END $$;
GRANT DELETE ON public.asiento_partidas TO nawa_operativo;
GRANT USAGE ON SEQUENCE public.asientos_contables_id_seq TO nawa_operativo;

-- Los asientos manuales se identifican como origen de sí mismos.
UPDATE public.asientos_contables SET numero_origen=id
WHERE transaccion_origen='AM' AND numero_origen IS DISTINCT FROM id;

GRANT DELETE ON public.asientos_contables TO nawa_operativo;

ALTER TABLE public.asiento_partidas ADD COLUMN IF NOT EXISTS ajuste_redondeo boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS asiento_partidas_un_redondeo
    ON public.asiento_partidas(empresa_id,asiento) WHERE ajuste_redondeo;

ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS cuenta_redondeo_perdida bigint,
    ADD COLUMN IF NOT EXISTS cuenta_redondeo_ganancia bigint,
    ADD COLUMN IF NOT EXISTS cuenta_cambio_perdida bigint,
    ADD COLUMN IF NOT EXISTS cuenta_cambio_ganancia bigint;
DO $$
DECLARE campo text;
BEGIN
    FOREACH campo IN ARRAY ARRAY['cuenta_redondeo_perdida','cuenta_redondeo_ganancia','cuenta_cambio_perdida','cuenta_cambio_ganancia'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.opciones'::regclass
                       AND conname='opciones_' || campo || '_fk') THEN
            EXECUTE format('ALTER TABLE public.opciones ADD CONSTRAINT %I FOREIGN KEY (empresa_id,%I)
                            REFERENCES public.cuentas_contables(empresa_id,id)', 'opciones_' || campo || '_fk', campo);
        END IF;
    END LOOP;
END $$;
