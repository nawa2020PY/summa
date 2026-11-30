ALTER TABLE public.documentos_stock ADD COLUMN IF NOT EXISTS numero_tipo bigint;

CREATE SCHEMA IF NOT EXISTS nawa_interno;
CREATE TABLE IF NOT EXISTS nawa_interno.numeros_documentos_stock (
    empresa bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
    tipo text NOT NULL,
    ultimo bigint NOT NULL,
    PRIMARY KEY (empresa, tipo)
);

-- Los documentos existentes conservan el ID como número visible.
INSERT INTO nawa_interno.numeros_documentos_stock AS contador (empresa,tipo,ultimo)
SELECT s.empresa,d.tipo,max(coalesce(d.numero_tipo,d.id))
FROM public.documentos_stock d JOIN public.sucursales s ON s.id=d.sucursal
GROUP BY s.empresa,d.tipo
ON CONFLICT (empresa,tipo) DO UPDATE SET ultimo=greatest(contador.ultimo,excluded.ultimo);

CREATE OR REPLACE FUNCTION nawa_interno.asignar_numero_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    empresa_documento bigint;
BEGIN
    SELECT s.empresa INTO STRICT empresa_documento FROM public.sucursales s WHERE s.id=NEW.sucursal;
    IF TG_OP = 'UPDATE' THEN
        IF NEW.numero_tipo IS DISTINCT FROM OLD.numero_tipo OR NEW.tipo IS DISTINCT FROM OLD.tipo
           OR empresa_documento IS DISTINCT FROM (SELECT s.empresa FROM public.sucursales s WHERE s.id=OLD.sucursal) THEN
            RAISE EXCEPTION 'El número, tipo y empresa del movimiento de stock no pueden cambiar.';
        END IF;
        RETURN NEW;
    END IF;

    INSERT INTO nawa_interno.numeros_documentos_stock AS contador (empresa,tipo,ultimo)
    VALUES (empresa_documento,NEW.tipo,1)
    ON CONFLICT (empresa,tipo) DO UPDATE SET ultimo=contador.ultimo+1
    RETURNING ultimo INTO NEW.numero_tipo;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS asignar_numero_stock ON public.documentos_stock;
CREATE TRIGGER asignar_numero_stock
    BEFORE INSERT OR UPDATE OF numero_tipo,tipo,sucursal ON public.documentos_stock
    FOR EACH ROW EXECUTE FUNCTION nawa_interno.asignar_numero_stock();
