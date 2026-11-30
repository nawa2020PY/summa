ALTER TABLE documento_articulos
    ADD COLUMN IF NOT EXISTS costo_unitario_pyg numeric(20,4);

CREATE OR REPLACE FUNCTION asignar_costo_unitario_venta() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.costo_unitario_pyg IS NULL THEN
        SELECT c.costo_actual INTO NEW.costo_unitario_pyg
        FROM documentos f
        JOIN sucursales s ON s.id=f.sucursal
        JOIN costos_articulos c ON (c.empresa,c.articulo,c.unidad)=(s.empresa,NEW.articulo,NEW.unidad)
        WHERE f.id=NEW.documento AND f.tipo='Venta';
    END IF;
    RETURN NEW;
END $$;

-- PostgreSQL ejecuta los triggers del mismo evento por nombre. La unidad debe estar asignada.
DROP TRIGGER IF EXISTS registrar_costo_unitario_venta ON documento_articulos;
CREATE TRIGGER registrar_costo_unitario_venta BEFORE INSERT ON documento_articulos
FOR EACH ROW EXECUTE FUNCTION asignar_costo_unitario_venta();
