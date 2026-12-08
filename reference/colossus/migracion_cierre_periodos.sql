INSERT INTO public.registros_transaccionales(codigo,nombre)
VALUES ('AM','Asiento manual') ON CONFLICT (codigo) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.cierres_contables (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    transaccion text NOT NULL REFERENCES public.registros_transaccionales(codigo),
    hasta date NOT NULL CHECK (isfinite(hasta)),
    comentario text,
    aprobado boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text NOT NULL,
    editado_en timestamptz,
    editado_por text,
    aprobado_en timestamptz,
    aprobado_por text,
    reabierto_en timestamptz,
    reabierto_por text,
    motivo_reapertura text
);

DROP TRIGGER IF EXISTS controlar_cierre_contable ON public.cierres_contables;
ALTER TABLE public.cierres_contables ADD COLUMN IF NOT EXISTS aprobado boolean NOT NULL DEFAULT false;

DO $migrar$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.cierres_contables'::regclass
               AND attname='estado' AND NOT attisdropped) THEN
        UPDATE public.cierres_contables SET aprobado=(estado='aprobado');
        ALTER TABLE public.cierres_contables DROP COLUMN estado;
    END IF;
END
$migrar$;

ALTER TABLE public.cierres_contables
    DROP CONSTRAINT IF EXISTS cierres_contables_auditoria_aprobacion,
    ADD CONSTRAINT cierres_contables_auditoria_aprobacion CHECK (
        (NOT aprobado OR aprobado_en IS NOT NULL)
        AND ((aprobado_en IS NULL) = (aprobado_por IS NULL))
        AND ((reabierto_en IS NULL) = (reabierto_por IS NULL))
    );

CREATE UNIQUE INDEX IF NOT EXISTS cierres_contables_aprobados_idx
    ON public.cierres_contables(empresa_id,transaccion,hasta DESC) WHERE aprobado;

ALTER TABLE public.cierres_contables ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.cierres_contables;
CREATE POLICY nawa_empresa ON public.cierres_contables TO nawa_operativo
    USING (empresa_id=public.nawa_empresa()) WITH CHECK (empresa_id=public.nawa_empresa());
GRANT SELECT, INSERT, UPDATE ON public.cierres_contables TO nawa_operativo;
GRANT USAGE ON SEQUENCE public.cierres_contables_id_seq TO nawa_operativo;

CREATE OR REPLACE FUNCTION public.bloquear_corte_contable(p_empresa bigint,p_tipo text)
RETURNS void LANGUAGE sql SET search_path=pg_catalog,public AS $$
    SELECT pg_advisory_xact_lock(hashtextextended('colossus:cierre:' || p_empresa::text || ':' || p_tipo,0))
$$;

-- Llamar en la misma transacción que aprueba, desaprueba o anula el asiento.
CREATE OR REPLACE FUNCTION public.validar_fecha_contable(p_empresa bigint,p_tipo text,p_fecha date)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
    corte date;
BEGIN
    PERFORM public.bloquear_corte_contable(p_empresa,p_tipo);
    SELECT max(hasta) INTO corte FROM public.cierres_contables
    WHERE empresa_id=p_empresa AND transaccion=p_tipo AND aprobado;
    IF p_fecha<=corte THEN
        RAISE EXCEPTION 'La fecha contable está cerrada para este tipo de transacción hasta el %.',
            to_char(corte,'DD/MM/YYYY');
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.controlar_cierre_contable()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
    ultimo bigint;
    corte date;
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.aprobado THEN
            RAISE EXCEPTION 'Creá el cierre como borrador antes de aprobarlo.';
        END IF;
        RETURN NEW;
    END IF;

    IF (NEW.empresa_id,NEW.id,NEW.creado_en,NEW.creado_por)
        IS DISTINCT FROM (OLD.empresa_id,OLD.id,OLD.creado_en,OLD.creado_por)
        OR (OLD.aprobado AND (NEW.transaccion,NEW.hasta,NEW.comentario,NEW.aprobado_en,NEW.aprobado_por)
            IS DISTINCT FROM (OLD.transaccion,OLD.hasta,OLD.comentario,OLD.aprobado_en,OLD.aprobado_por)) THEN
        RAISE EXCEPTION 'Desaprobá el cierre antes de editarlo.';
    END IF;

    IF OLD.aprobado = NEW.aprobado THEN
        RETURN NEW;
    END IF;

    PERFORM public.bloquear_corte_contable(NEW.empresa_id,NEW.transaccion);
    SELECT id,hasta INTO ultimo,corte FROM public.cierres_contables
    WHERE empresa_id=NEW.empresa_id AND transaccion=NEW.transaccion AND aprobado
    ORDER BY hasta DESC LIMIT 1;

    IF NEW.aprobado THEN
        IF NEW.hasta<=corte THEN
            RAISE EXCEPTION 'La fecha debe ser posterior al cierre vigente del %.',to_char(corte,'DD/MM/YYYY');
        END IF;
    ELSIF ultimo IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'Solo se puede desaprobar el último cierre aprobado de este tipo.';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER controlar_cierre_contable BEFORE INSERT OR UPDATE ON public.cierres_contables
    FOR EACH ROW EXECUTE FUNCTION public.controlar_cierre_contable();
