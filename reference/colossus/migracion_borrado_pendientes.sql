CREATE OR REPLACE FUNCTION proteger_documento_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    actor bigint;
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.aprobado OR NEW.anulado THEN
            RAISE EXCEPTION 'El documento debe crearse pendiente.';
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP='DELETE' THEN
        IF OLD.aprobado OR OLD.anulado THEN
            RAISE EXCEPTION 'No se puede borrar un registro aprobado o anulado.';
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.anulado THEN
        RAISE EXCEPTION 'El documento está anulado.';
    END IF;
    IF NEW.anulado AND (NOT OLD.aprobado OR NOT NEW.aprobado) THEN
        RAISE EXCEPTION 'Solo se puede anular un documento aprobado.';
    END IF;
    IF (OLD.aprobado OR NEW.aprobado) AND
        (NEW.fecha,NEW.sucursal,NEW.deposito,NEW.sucursal_destino,NEW.deposito_destino,NEW.causa)
        IS DISTINCT FROM
        (OLD.fecha,OLD.sucursal,OLD.deposito,OLD.sucursal_destino,OLD.deposito_destino,OLD.causa) THEN
        RAISE EXCEPTION 'Desaprobá el documento antes de editar su cabecera.';
    END IF;
    IF (NEW.id,NEW.tipo,NEW.creado_en,NEW.creado_por) IS DISTINCT FROM
       (OLD.id,OLD.tipo,OLD.creado_en,OLD.creado_por) THEN
        RAISE EXCEPTION 'No se pueden cambiar los datos de identificación o creación.';
    END IF;
    actor := nullif(current_setting('pos.usuario_stock',true),'')::bigint;
    IF actor IS NULL THEN
        RAISE EXCEPTION 'Identificá el usuario de la operación de stock.';
    END IF;
    NEW.version := OLD.version+1;
    NEW.editado_en := now();
    NEW.editado_por := actor;
    NEW.aprobado_en := OLD.aprobado_en;
    NEW.aprobado_por := OLD.aprobado_por;
    NEW.desaprobado_en := OLD.desaprobado_en;
    NEW.desaprobado_por := OLD.desaprobado_por;
    NEW.anulado_en := OLD.anulado_en;
    NEW.anulado_por := OLD.anulado_por;
    IF NEW.anulado THEN
        NEW.anulado_en := now();
        NEW.anulado_por := actor;
    ELSIF NEW.aprobado AND NOT OLD.aprobado THEN
        NEW.aprobado_en := now();
        NEW.aprobado_por := actor;
    ELSIF OLD.aprobado AND NOT NEW.aprobado THEN
        NEW.desaprobado_en := now();
        NEW.desaprobado_por := actor;
    END IF;
    RETURN NEW;
END $$;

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
