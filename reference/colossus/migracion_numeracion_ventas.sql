LOCK TABLE documentos, rangos_seriales IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid='rangos_seriales'::regclass
          AND conname='rangos_seriales_siguiente_check'
    ) THEN
        -- Remove the original unnamed check by its referenced columns.
        DECLARE anterior text;
        BEGIN
            SELECT c.conname INTO anterior FROM pg_constraint c
            WHERE c.conrelid='rangos_seriales'::regclass AND c.contype='c'
              AND pg_get_constraintdef(c.oid) LIKE '%numero_actual%numero_inicial%numero_final%';
            IF anterior IS NOT NULL THEN
                EXECUTE format('ALTER TABLE rangos_seriales DROP CONSTRAINT %I', anterior);
            END IF;
        END;
        ALTER TABLE rangos_seriales DISABLE TRIGGER rangos_seriales_validar;
        UPDATE rangos_seriales SET numero_actual=numero_actual+1;
        ALTER TABLE rangos_seriales ENABLE TRIGGER rangos_seriales_validar;
        ALTER TABLE rangos_seriales ADD CONSTRAINT rangos_seriales_siguiente_check
            CHECK(numero_actual BETWEEN numero_inicial AND numero_final+1);
        UPDATE documentos SET aprobado=true
        WHERE tipo IN ('Venta','Nota de crédito') AND NOT aprobado;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION validar_rango_serial() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    codigo_sucursal text;
    punto text;
BEGIN
    IF TG_OP='UPDATE' AND pg_trigger_depth()>1 THEN
        RETURN NEW;
    END IF;
    IF NEW.fecha_inicio IS NULL OR NEW.fecha_fin IS NULL OR NEW.numero_inicial IS NULL
        OR NEW.numero_final IS NULL OR NEW.numero_inicial>NEW.numero_final OR NEW.fecha_inicio>NEW.fecha_fin THEN
        RAISE EXCEPTION 'Completá una vigencia y un intervalo de números válidos.';
    END IF;
    SELECT s.codigo,c.punto_expedicion INTO codigo_sucursal,punto
        FROM cajas c JOIN computadoras e ON e.id=c.computadora JOIN sucursales s ON s.id=e.sucursal
        WHERE c.id=NEW.caja AND s.id=NEW.sucursal FOR NO KEY UPDATE OF s;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'La caja debe pertenecer a la sucursal seleccionada.';
    END IF;
    IF codigo_sucursal !~ '^[0-9]{1,3}$' OR punto IS NULL OR punto !~ '^[0-9]{1,3}$' THEN
        RAISE EXCEPTION 'Configurá un código de sucursal y un punto de expedición numéricos de hasta tres dígitos.';
    END IF;
    NEW.prefijo := lpad(codigo_sucursal,3,'0') || '-' || lpad(punto,3,'0');
    IF TG_OP='INSERT' THEN
        NEW.numero_actual := NEW.numero_inicial;
    ELSIF OLD.numero_actual>OLD.numero_inicial THEN
        IF (NEW.caja,NEW.sucursal,NEW.tipo_documento,NEW.timbrado,NEW.prefijo,NEW.numero_inicial,NEW.fecha_inicio)
           IS DISTINCT FROM (OLD.caja,OLD.sucursal,OLD.tipo_documento,OLD.timbrado,OLD.prefijo,OLD.numero_inicial,OLD.fecha_inicio) THEN
            RAISE EXCEPTION 'El rango ya fue utilizado. Creá un rango nuevo para cambiar sus datos de emisión.';
        END IF;
        NEW.numero_actual := OLD.numero_actual;
    ELSE
        NEW.numero_actual := NEW.numero_inicial;
    END IF;
    IF EXISTS (
        SELECT 1 FROM rangos_seriales r WHERE r.id<>NEW.id AND r.sucursal=NEW.sucursal
          AND r.tipo_documento=NEW.tipo_documento AND (
            (r.caja=NEW.caja AND r.activo AND NEW.activo AND
                r.fecha_inicio<=NEW.fecha_fin AND NEW.fecha_inicio<=r.fecha_fin)
            OR (r.prefijo=NEW.prefijo AND r.timbrado=NEW.timbrado AND
                r.numero_inicial<=NEW.numero_final AND NEW.numero_inicial<=r.numero_final)
        )
    ) THEN
        RAISE EXCEPTION 'La vigencia o los números se superponen con otro rango serial.';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION numerar_documento() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    serie rangos_seriales%ROWTYPE;
    tipo_rango text;
    numero_asignado integer;
BEGIN
    tipo_rango := CASE WHEN NEW.tipo='Venta' THEN 'Factura' ELSE 'Nota de crédito' END;
    SELECT r.* INTO serie FROM rangos_seriales r
        JOIN cajas c ON c.id=r.caja JOIN computadoras e ON e.id=c.computadora
        JOIN sucursales s ON s.id=e.sucursal AND s.id=r.sucursal
        WHERE r.caja=NEW.caja_emision AND r.sucursal=NEW.sucursal AND r.tipo_documento=tipo_rango
          AND r.activo AND NEW.emision BETWEEN r.fecha_inicio AND r.fecha_fin
          AND s.codigo ~ '^[0-9]{1,3}$' AND c.punto_expedicion ~ '^[0-9]{1,3}$'
          AND r.prefijo=lpad(s.codigo,3,'0')||'-'||lpad(c.punto_expedicion,3,'0')
          AND (NEW.rango_serial IS NULL OR r.id=NEW.rango_serial)
        FOR UPDATE OF r;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No hay un rango vigente de % para esta caja y sucursal.',tipo_rango;
    END IF;

    numero_asignado := COALESCE(NEW.numero::integer, serie.numero_actual);
    IF NEW.aprobado AND EXISTS (
        SELECT 1 FROM documentos d WHERE d.id<>NEW.id AND d.sucursal=NEW.sucursal
          AND d.tipo=NEW.tipo AND d.timbrado=serie.timbrado
          AND d.numero_legal=serie.prefijo||'-'||lpad(numero_asignado::text,7,'0')
    ) THEN
        -- Two drafts can show the same number before approval.
        numero_asignado := serie.numero_actual;
    END IF;
    IF numero_asignado NOT BETWEEN serie.numero_inicial AND serie.numero_final THEN
        RAISE EXCEPTION 'El número de % está fuera del rango o el rango está agotado.',tipo_rango;
    END IF;

    NEW.rango_serial := serie.id;
    NEW.numero := numero_asignado::text;
    NEW.timbrado := serie.timbrado;
    NEW.inicio_timbrado := serie.fecha_inicio;
    NEW.fin_timbrado := serie.fecha_fin;
    IF NEW.aprobado THEN
        NEW.numero_legal := serie.prefijo||'-'||lpad(numero_asignado::text,7,'0');
        NEW.compra_aprobado_en := now();
        NEW.compra_aprobado_por := nullif(current_setting('pos.usuario_stock', true),'')::bigint;
        IF TG_OP='UPDATE' THEN
            NEW.version_compra := OLD.version_compra+1;
            NEW.compra_editado_en := NEW.compra_aprobado_en;
            NEW.compra_editado_por := NEW.compra_aprobado_por;
        END IF;
        IF numero_asignado >= serie.numero_actual THEN
            UPDATE rangos_seriales SET numero_actual=serie.numero_actual+1 WHERE id=serie.id;
        END IF;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS documentos_numerar ON documentos;
DROP TRIGGER IF EXISTS numeros_venta_insertar ON documentos;
CREATE TRIGGER numeros_venta_insertar BEFORE INSERT ON documentos
    FOR EACH ROW WHEN (NEW.tipo IN ('Venta','Nota de crédito')) EXECUTE FUNCTION numerar_documento();

DROP TRIGGER IF EXISTS numeros_venta_aprobar ON documentos;
CREATE TRIGGER numeros_venta_aprobar BEFORE UPDATE OF aprobado ON documentos
    FOR EACH ROW WHEN (NEW.tipo IN ('Venta','Nota de crédito') AND NEW.aprobado AND NOT OLD.aprobado
                       AND OLD.numero_legal IS NULL AND NOT NEW.anulado)
    EXECUTE FUNCTION numerar_documento();
