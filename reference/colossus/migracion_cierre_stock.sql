CREATE TABLE IF NOT EXISTS public.cierres_stock (
    empresa bigint NOT NULL REFERENCES public.empresas(id),
    hasta date NOT NULL,
    confirmado_en timestamptz NOT NULL DEFAULT now(),
    confirmado_por text NOT NULL,
    PRIMARY KEY (empresa,hasta)
);
CREATE TABLE IF NOT EXISTS public.cierre_stock_detalle (
    empresa bigint NOT NULL,
    hasta date NOT NULL,
    deposito bigint NOT NULL REFERENCES public.depositos(id),
    articulo bigint NOT NULL REFERENCES public.articulos(id),
    cantidad numeric NOT NULL CHECK (cantidad > 0),
    costo_unitario numeric NOT NULL CHECK (costo_unitario >= 0),
    valor numeric GENERATED ALWAYS AS (cantidad*costo_unitario) STORED,
    PRIMARY KEY (empresa,hasta,deposito,articulo),
    FOREIGN KEY (empresa,hasta) REFERENCES public.cierres_stock(empresa,hasta)
);
ALTER TABLE movimientos_stock ADD COLUMN IF NOT EXISTS fecha_efectiva date;
UPDATE movimientos_stock m SET fecha_efectiva=COALESCE(
    (SELECT fecha FROM documentos_stock WHERE id=m.documento_stock),
    (SELECT emision FROM documentos WHERE id=m.compra),
    (SELECT d.emision FROM documento_articulos l JOIN documentos d ON d.id=l.documento WHERE l.id=m.linea_documento),
    m.fecha::date)
WHERE fecha_efectiva IS NULL;
ALTER TABLE movimientos_stock ALTER COLUMN fecha_efectiva SET NOT NULL;

CREATE OR REPLACE FUNCTION public.proteger_corte_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
    empresa_stock bigint;
    corte date;
    fecha_movimiento date;
BEGIN
    SELECT s.empresa INTO STRICT empresa_stock
        FROM depositos d JOIN sucursales s ON s.id=d.sucursal
        WHERE d.id=CASE WHEN TG_OP='INSERT' THEN NEW.deposito ELSE OLD.deposito END;
    PERFORM bloquear_corte_contable(empresa_stock,'STOCK');
    SELECT max(hasta) INTO corte FROM cierres_stock WHERE empresa=empresa_stock;
    IF TG_OP<>'INSERT' AND OLD.fecha_efectiva<=corte THEN
        RAISE EXCEPTION 'El inventario está cerrado hasta el %.',corte;
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    fecha_movimiento:=COALESCE(
        (SELECT fecha FROM documentos_stock WHERE id=NEW.documento_stock),
        (SELECT emision FROM documentos WHERE id=NEW.compra),
        (SELECT d.emision FROM documento_articulos l JOIN documentos d ON d.id=l.documento WHERE l.id=NEW.linea_documento),
        NEW.fecha_efectiva,NEW.fecha::date);
    IF fecha_movimiento<=corte THEN
        RAISE EXCEPTION 'El inventario está cerrado hasta el %.',corte;
    END IF;
    NEW.fecha_efectiva:=fecha_movimiento;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS proteger_corte_stock ON movimientos_stock;
CREATE TRIGGER proteger_corte_stock BEFORE INSERT OR UPDATE OR DELETE ON movimientos_stock
    FOR EACH ROW EXECUTE FUNCTION public.proteger_corte_stock();

ALTER TABLE public.cierres_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cierre_stock_detalle ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.cierres_stock;
CREATE POLICY nawa_empresa ON public.cierres_stock TO nawa_operativo
    USING (empresa=public.nawa_empresa()) WITH CHECK (empresa=public.nawa_empresa());
DROP POLICY IF EXISTS nawa_empresa ON public.cierre_stock_detalle;
CREATE POLICY nawa_empresa ON public.cierre_stock_detalle TO nawa_operativo
    USING (empresa=public.nawa_empresa()) WITH CHECK (empresa=public.nawa_empresa());
GRANT SELECT, INSERT ON public.cierres_stock, public.cierre_stock_detalle TO nawa_operativo;
