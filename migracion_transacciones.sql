CREATE TABLE IF NOT EXISTS registros_transaccionales (
    codigo text PRIMARY KEY CHECK (btrim(codigo) <> ''),
    nombre text NOT NULL CHECK (btrim(nombre) <> '')
);

INSERT INTO registros_transaccionales (codigo, nombre) VALUES
    ('OC', 'Orden de compra'),
    ('FC', 'Factura de compra'),
    ('NCC', 'Nota de crédito de compra'),
    ('FV', 'Factura de venta'),
    ('NCV', 'Nota de crédito de venta'),
    ('ES', 'Entrada de stock'),
    ('SS', 'Salida de stock'),
    ('TS', 'Traslado de stock'),
    ('CS', 'Conteo de stock'),
    ('TC', 'Turno de caja')
ON CONFLICT (codigo) DO NOTHING;

ALTER TABLE documentos
    ADD COLUMN IF NOT EXISTS transaccion_origen text GENERATED ALWAYS AS (
        CASE WHEN orden_compra IS NOT NULL THEN 'OC'
             WHEN origen IS NOT NULL AND tipo = 'Compra' THEN 'FC'
             WHEN origen IS NOT NULL AND tipo = 'Nota de crédito' THEN 'FV' END
    ) STORED REFERENCES registros_transaccionales(codigo),
    ADD COLUMN IF NOT EXISTS numero_transaccion_origen bigint GENERATED ALWAYS AS (
        coalesce(orden_compra, origen)
    ) STORED;

ALTER TABLE documentos_stock
    ADD COLUMN IF NOT EXISTS transaccion_origen text GENERATED ALWAYS AS (
        CASE WHEN orden_compra IS NOT NULL THEN 'OC' END
    ) STORED REFERENCES registros_transaccionales(codigo),
    ADD COLUMN IF NOT EXISTS numero_transaccion_origen bigint GENERATED ALWAYS AS (orden_compra) STORED;

ALTER TABLE ordenes_compra
    DROP CONSTRAINT IF EXISTS ordenes_compra_origen_completo,
    ADD COLUMN IF NOT EXISTS transaccion_origen text REFERENCES registros_transaccionales(codigo),
    ADD COLUMN IF NOT EXISTS numero_transaccion_origen bigint,
    ADD CONSTRAINT ordenes_compra_origen_completo CHECK (
        (transaccion_origen IS NULL AND numero_transaccion_origen IS NULL)
        OR (transaccion_origen IS NOT NULL AND numero_transaccion_origen IS NOT NULL AND numero_transaccion_origen > 0)
    );

ALTER TABLE conteos
    DROP CONSTRAINT IF EXISTS conteos_origen_completo,
    ADD COLUMN IF NOT EXISTS transaccion_origen text REFERENCES registros_transaccionales(codigo),
    ADD COLUMN IF NOT EXISTS numero_transaccion_origen bigint,
    ADD CONSTRAINT conteos_origen_completo CHECK (
        (transaccion_origen IS NULL AND numero_transaccion_origen IS NULL)
        OR (transaccion_origen IS NOT NULL AND numero_transaccion_origen IS NOT NULL AND numero_transaccion_origen > 0)
    );

ALTER TABLE sesiones
    DROP CONSTRAINT IF EXISTS sesiones_origen_completo,
    ADD COLUMN IF NOT EXISTS transaccion_origen text REFERENCES registros_transaccionales(codigo),
    ADD COLUMN IF NOT EXISTS numero_transaccion_origen bigint,
    ADD CONSTRAINT sesiones_origen_completo CHECK (
        (transaccion_origen IS NULL AND numero_transaccion_origen IS NULL)
        OR (transaccion_origen IS NOT NULL AND numero_transaccion_origen IS NOT NULL AND numero_transaccion_origen > 0)
    );

-- Las columnas generadas se calculan después de los disparadores BEFORE.
CREATE OR REPLACE FUNCTION proteger_compra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor bigint;
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.aprobado OR NEW.anulado THEN RAISE EXCEPTION 'La compra debe crearse pendiente.'; END IF;
        RETURN NEW;
    END IF;
    IF TG_OP='DELETE' THEN
        IF OLD.aprobado OR OLD.anulado THEN
            RAISE EXCEPTION 'No se puede borrar un registro aprobado o anulado.';
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.anulado OR (NEW.anulado AND (NOT OLD.aprobado OR NOT NEW.aprobado)) THEN
        RAISE EXCEPTION 'Solo se puede anular una compra aprobada y vigente.';
    END IF;
    IF (NEW.id,NEW.tipo,NEW.fecha,NEW.usuario,NEW.solicitud) IS DISTINCT FROM
       (OLD.id,OLD.tipo,OLD.fecha,OLD.usuario,OLD.solicitud) THEN
        RAISE EXCEPTION 'No se puede modificar la identificación de la compra.';
    END IF;
    IF (OLD.aprobado OR NEW.aprobado) AND
       (to_jsonb(NEW)-ARRAY['aprobado','anulado','transaccion_origen','numero_transaccion_origen']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['aprobado','anulado','transaccion_origen','numero_transaccion_origen']) THEN
        RAISE EXCEPTION 'Desaprobá la compra antes de editarla.';
    END IF;
    actor := nullif(current_setting('pos.usuario_stock',true),'')::bigint;
    IF actor IS NULL THEN RAISE EXCEPTION 'Identificá el usuario de la operación de compra.'; END IF;
    NEW.version_compra := OLD.version_compra+1;
    NEW.compra_editado_en := now();
    NEW.compra_editado_por := actor;
    NEW.compra_aprobado_en := OLD.compra_aprobado_en;
    NEW.compra_aprobado_por := OLD.compra_aprobado_por;
    NEW.compra_desaprobado_en := OLD.compra_desaprobado_en;
    NEW.compra_desaprobado_por := OLD.compra_desaprobado_por;
    NEW.compra_anulado_en := OLD.compra_anulado_en;
    NEW.compra_anulado_por := OLD.compra_anulado_por;
    IF NEW.anulado THEN
        NEW.compra_anulado_en := now();
        NEW.compra_anulado_por := actor;
    ELSIF NEW.aprobado AND NOT OLD.aprobado THEN
        IF NOT EXISTS (SELECT 1 FROM documento_articulos WHERE documento=NEW.id) THEN
            RAISE EXCEPTION 'Agregá al menos un artículo antes de aprobar.';
        END IF;
        NEW.compra_aprobado_en := now();
        NEW.compra_aprobado_por := actor;
    ELSIF OLD.aprobado AND NOT NEW.aprobado THEN
        NEW.compra_desaprobado_en := now();
        NEW.compra_desaprobado_por := actor;
    END IF;
    RETURN NEW;
END $$;
