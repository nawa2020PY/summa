-- Solo las entradas de stock (cantidad > 0) recalculan costo promedio / costo actual.
-- Las salidas (cantidad < 0) no deben disparar el recálculo.
CREATE OR REPLACE FUNCTION public.actualizar_costos_movimiento() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.cantidad > 0 THEN
        PERFORM public.recalcular_costos_articulo(s.empresa, NEW.articulo)
          FROM public.depositos d
          JOIN public.sucursales s ON s.id = d.sucursal
         WHERE d.id = NEW.deposito;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS actualizar_costos_movimiento ON public.movimientos_stock;
CREATE TRIGGER actualizar_costos_movimiento
    AFTER INSERT ON public.movimientos_stock
    FOR EACH ROW
    EXECUTE FUNCTION public.actualizar_costos_movimiento();
