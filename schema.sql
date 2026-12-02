CREATE TABLE IF NOT EXISTS empresas (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 nombre text NOT NULL, comercial text, ruc text UNIQUE NOT NULL, direccion text NOT NULL, telefono text, correo text
);
CREATE TABLE IF NOT EXISTS sucursales (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, empresa bigint NOT NULL REFERENCES empresas,
 codigo text NOT NULL, nombre text NOT NULL, direccion text NOT NULL, ciudad text, UNIQUE(empresa,codigo)
);
CREATE TABLE IF NOT EXISTS computadoras (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sucursal bigint NOT NULL REFERENCES sucursales,
 codigo text UNIQUE NOT NULL, nombre text NOT NULL, impresora text, papel integer NOT NULL DEFAULT 80 CHECK(papel IN (58,80))
);
CREATE TABLE IF NOT EXISTS depositos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sucursal bigint NOT NULL REFERENCES sucursales,
 codigo text NOT NULL, nombre text NOT NULL, UNIQUE(sucursal,codigo)
);
CREATE TABLE IF NOT EXISTS cajas (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, computadora bigint NOT NULL REFERENCES computadoras,
 codigo text UNIQUE NOT NULL, nombre text NOT NULL, punto_expedicion text
);
CREATE TABLE IF NOT EXISTS usuarios (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, nombre text NOT NULL, usuario text UNIQUE NOT NULL,
 clave_hash text NOT NULL, rol text NOT NULL CHECK(rol IN ('Administrador','Cajero')), activo boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS articulos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, codigo text UNIQUE NOT NULL, nombre text NOT NULL,
 barras text UNIQUE, unidad text NOT NULL DEFAULT 'UN', iva numeric(5,2) NOT NULL DEFAULT 10 CHECK(iva IN (0,5,10)),
 controla_stock boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS clientes (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, nombre text NOT NULL, documento text UNIQUE, direccion text, telefono text, correo text
);
CREATE TABLE IF NOT EXISTS proveedores (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, nombre text NOT NULL, documento text UNIQUE NOT NULL, direccion text, telefono text, correo text
);
CREATE TABLE IF NOT EXISTS medios_pago (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, nombre text UNIQUE NOT NULL, efectivo boolean NOT NULL DEFAULT false
);
INSERT INTO medios_pago(nombre,efectivo) VALUES
 ('Efectivo',true),('Tarjeta de crédito',false),('Tarjeta de débito',false),('Cheque',false),
 ('Vale',false),('Transferencia',false),('Otros',false) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS medios_sucursal (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sucursal bigint NOT NULL REFERENCES sucursales,
 medio bigint NOT NULL REFERENCES medios_pago, habilitado boolean NOT NULL DEFAULT true, UNIQUE(sucursal,medio)
);
CREATE TABLE IF NOT EXISTS listas_precios (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, nombre text UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS precios (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, lista bigint NOT NULL REFERENCES listas_precios,
 articulo bigint NOT NULL REFERENCES articulos, precio numeric(18,0) NOT NULL CHECK(precio >= 0), UNIQUE(lista, articulo)
);
CREATE TABLE IF NOT EXISTS descuentos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, nombre text NOT NULL, articulo bigint NOT NULL REFERENCES articulos,
 porcentaje numeric(5,2) NOT NULL CHECK(porcentaje BETWEEN 0 AND 100), desde date NOT NULL, hasta date NOT NULL CHECK(hasta >= desde)
);
CREATE TABLE IF NOT EXISTS sesiones (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, caja bigint NOT NULL REFERENCES cajas,
 usuario bigint NOT NULL REFERENCES usuarios, apertura timestamptz NOT NULL DEFAULT now(), cierre timestamptz,
 cerrado_por bigint REFERENCES usuarios
);
CREATE UNIQUE INDEX IF NOT EXISTS caja_abierta ON sesiones(caja) WHERE cierre IS NULL;
CREATE TABLE IF NOT EXISTS arqueos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sesion bigint NOT NULL REFERENCES sesiones,
 medio bigint NOT NULL REFERENCES medios_pago, fondo numeric(18,0) NOT NULL DEFAULT 0 CHECK(fondo >= 0),
 esperado numeric(18,0), declarado numeric(18,0) CHECK(declarado >= 0),
 diferencia numeric(18,0) GENERATED ALWAYS AS (declarado-esperado) STORED, UNIQUE(sesion,medio)
);
CREATE TABLE IF NOT EXISTS documentos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tipo text NOT NULL CHECK(tipo IN ('Venta','Compra','Nota de crédito')),
 sucursal bigint NOT NULL REFERENCES sucursales, deposito bigint NOT NULL REFERENCES depositos,
 cliente bigint REFERENCES clientes, proveedor bigint REFERENCES proveedores, origen bigint REFERENCES documentos,
 sesion bigint REFERENCES sesiones, usuario bigint NOT NULL REFERENCES usuarios, lista bigint REFERENCES listas_precios,
 fecha timestamptz NOT NULL DEFAULT now(), emision date NOT NULL DEFAULT current_date, numero text, timbrado text,
 condicion text NOT NULL CHECK(condicion IN ('Contado','Crédito')), vencimiento date, motivo text,
 total numeric(18,0) NOT NULL CHECK(total >= 0), copia_ticket jsonb NOT NULL DEFAULT '{}', solicitud uuid UNIQUE NOT NULL
);
CREATE INDEX IF NOT EXISTS documentos_tipo_fecha ON documentos(tipo,fecha DESC,id DESC);
CREATE TABLE IF NOT EXISTS documento_articulos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, documento bigint NOT NULL REFERENCES documentos,
 articulo bigint NOT NULL REFERENCES articulos, origen bigint REFERENCES documento_articulos,
 codigo text NOT NULL, barras text, descripcion text NOT NULL, cantidad numeric(18,3) NOT NULL CHECK(cantidad > 0),
 precio numeric(18,0) NOT NULL CHECK(precio >= 0), descuento numeric(18,0) NOT NULL CHECK(descuento >= 0),
 regla bigint REFERENCES descuentos, iva numeric(5,2) NOT NULL, importe_iva numeric(18,0) NOT NULL,
 total numeric(18,0) NOT NULL CHECK(total >= 0), repone boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS documento_pagos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, documento bigint NOT NULL REFERENCES documentos,
 medio bigint NOT NULL REFERENCES medios_pago, importe numeric(18,0) NOT NULL CHECK(importe > 0),
 referencia text, movimiento text NOT NULL CHECK(movimiento IN ('Cobro','Pago','Reintegro'))
);
CREATE TABLE IF NOT EXISTS movimientos_caja (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, arqueo bigint NOT NULL REFERENCES arqueos,
 pago bigint UNIQUE REFERENCES documento_pagos, usuario bigint NOT NULL REFERENCES usuarios,
 fecha timestamptz DEFAULT now(), concepto text NOT NULL, importe numeric(18,0) NOT NULL CHECK(importe <> 0)
);
CREATE TABLE IF NOT EXISTS stock (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, deposito bigint NOT NULL REFERENCES depositos,
 articulo bigint NOT NULL REFERENCES articulos, cantidad numeric(18,3) NOT NULL DEFAULT 0 CHECK(cantidad >= 0),
 revision bigint NOT NULL DEFAULT 0, UNIQUE(deposito,articulo)
);
CREATE TABLE IF NOT EXISTS conteos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, deposito bigint NOT NULL REFERENCES depositos,
 usuario bigint NOT NULL REFERENCES usuarios, fecha timestamptz NOT NULL DEFAULT now(), aplicado timestamptz,
 aplicado_por bigint REFERENCES usuarios, observacion text
);
CREATE TABLE IF NOT EXISTS conteo_articulos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, conteo bigint NOT NULL REFERENCES conteos,
 articulo bigint NOT NULL REFERENCES articulos, referencia numeric(18,3) NOT NULL, revision bigint NOT NULL,
 fisico numeric(18,3) CHECK(fisico >= 0), UNIQUE(conteo,articulo)
);
CREATE TABLE IF NOT EXISTS movimientos_stock (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, deposito bigint NOT NULL REFERENCES depositos,
 articulo bigint NOT NULL REFERENCES articulos, cantidad numeric(18,3) NOT NULL CHECK(cantidad <> 0),
 fecha timestamptz NOT NULL DEFAULT now(), usuario bigint NOT NULL REFERENCES usuarios, concepto text NOT NULL,
 linea_documento bigint UNIQUE REFERENCES documento_articulos, linea_conteo bigint UNIQUE REFERENCES conteo_articulos
);

-- Upgrade existing v1 installations without changing their article codes.
DO $$
DECLARE
    ultimo bigint;
BEGIN
    LOCK TABLE articulos IN ACCESS EXCLUSIVE MODE;
    IF to_regclass('articulos_codigo_seq') IS NULL THEN
        CREATE SEQUENCE articulos_codigo_seq AS bigint MINVALUE 1;
        SELECT max(CASE WHEN codigo ~ '^[0-9]{1,19}$'
                        THEN CASE WHEN codigo::numeric < 9223372036854775807
                                  THEN codigo::bigint END END)
        INTO ultimo FROM articulos;
        IF ultimo > 0 THEN
            PERFORM setval('articulos_codigo_seq', ultimo);
        END IF;
        ALTER SEQUENCE articulos_codigo_seq OWNED BY articulos.codigo;
    END IF;
    ALTER TABLE articulos ALTER COLUMN codigo SET DEFAULT nextval('articulos_codigo_seq')::text;
END $$;

-- A NULL type preserves legacy clients pending review. They remain taxable.
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS tipo_documento text
    CHECK (tipo_documento IN ('CI','RUC','Diplomático'));
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS exento boolean
    GENERATED ALWAYS AS (coalesce(tipo_documento = 'Diplomático', false)) STORED;

DO $$
DECLARE tabla text;
BEGIN
    FOREACH tabla IN ARRAY ARRAY['empresas','sucursales','computadoras','depositos','cajas',
         'usuarios','articulos','clientes','proveedores','medios_pago','medios_sucursal',
         'listas_precios','precios','descuentos','conteos','sesiones']
    LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS creado_en timestamptz, ADD COLUMN IF NOT EXISTS creado_por text,
          ADD COLUMN IF NOT EXISTS editado_en timestamptz, ADD COLUMN IF NOT EXISTS editado_por text,
          ADD COLUMN IF NOT EXISTS inactivado_en timestamptz, ADD COLUMN IF NOT EXISTS inactivado_por text', tabla);
    END LOOP;
END $$;

-- Existing master records start active. User access and branch payment settings
-- already have their own state columns.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE sucursales ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE computadoras ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE depositos ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE cajas ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE articulos ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE medios_pago ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE listas_precios ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE precios ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE descuentos ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS monedas (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, codigo text UNIQUE NOT NULL,
 descripcion text NOT NULL, local boolean NOT NULL DEFAULT false, activo boolean NOT NULL DEFAULT true,
 version bigint NOT NULL DEFAULT 1, creado_en timestamptz, creado_por text, editado_en timestamptz,
 editado_por text, inactivado_en timestamptz, inactivado_por text
);
CREATE UNIQUE INDEX IF NOT EXISTS moneda_local_unica ON monedas(local) WHERE local;
INSERT INTO monedas(codigo,descripcion,local) VALUES ('PYG','Guaraní',true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS tipos_pago (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, codigo text UNIQUE NOT NULL, descripcion text NOT NULL,
 medio bigint NOT NULL REFERENCES medios_pago, moneda bigint NOT NULL REFERENCES monedas,
 activo boolean NOT NULL DEFAULT true, mostrar_en_pos boolean NOT NULL DEFAULT true,
 version bigint NOT NULL DEFAULT 1, creado_en timestamptz, creado_por text,
 editado_en timestamptz, editado_por text, inactivado_en timestamptz, inactivado_por text,
 UNIQUE(id,medio)
);
DO $$
DECLARE moneda_base bigint;
BEGIN
 SELECT id INTO STRICT moneda_base FROM monedas WHERE codigo='PYG';
 IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='documentos' AND column_name='moneda') THEN
    INSERT INTO monedas(codigo,descripcion,local) VALUES ('USD','Dólar estadounidense',false) ON CONFLICT DO NOTHING;
    INSERT INTO tipos_pago(codigo,descripcion,medio,moneda)
       SELECT 'PYG-'||id,nombre,id,moneda_base FROM medios_pago;
    ALTER TABLE documentos ADD COLUMN moneda bigint REFERENCES monedas;
    UPDATE documentos SET moneda=moneda_base;
    ALTER TABLE documentos ALTER COLUMN moneda SET NOT NULL;
    ALTER TABLE listas_precios ADD COLUMN moneda bigint REFERENCES monedas;
    UPDATE listas_precios SET moneda=moneda_base;
    ALTER TABLE listas_precios ALTER COLUMN moneda SET NOT NULL;
    ALTER TABLE documento_pagos ADD COLUMN tipo_pago bigint;
    UPDATE documento_pagos p SET tipo_pago=t.id FROM tipos_pago t WHERE t.medio=p.medio AND t.moneda=moneda_base;
    ALTER TABLE documento_pagos ALTER COLUMN tipo_pago SET NOT NULL,
      ADD FOREIGN KEY(tipo_pago,medio) REFERENCES tipos_pago(id,medio);
    ALTER TABLE arqueos ADD COLUMN tipo_pago bigint;
    UPDATE arqueos a SET tipo_pago=t.id FROM tipos_pago t WHERE t.medio=a.medio AND t.moneda=moneda_base;
    ALTER TABLE arqueos DROP CONSTRAINT arqueos_sesion_medio_key,
      ALTER COLUMN tipo_pago SET NOT NULL, ADD UNIQUE(sesion,tipo_pago),
      ADD FOREIGN KEY(tipo_pago,medio) REFERENCES tipos_pago(id,medio);
    ALTER TABLE arqueos DROP COLUMN diferencia;
    ALTER TABLE arqueos ALTER COLUMN fondo TYPE numeric(20,2),
      ALTER COLUMN esperado TYPE numeric(20,2), ALTER COLUMN declarado TYPE numeric(20,2),
      ADD COLUMN diferencia numeric(20,2) GENERATED ALWAYS AS (declarado-esperado) STORED;
    ALTER TABLE documentos ALTER COLUMN total TYPE numeric(20,2);
    ALTER TABLE documento_articulos ALTER COLUMN precio TYPE numeric(20,2), ALTER COLUMN descuento TYPE numeric(20,2),
      ALTER COLUMN importe_iva TYPE numeric(20,2), ALTER COLUMN total TYPE numeric(20,2);
    ALTER TABLE documento_pagos ALTER COLUMN importe TYPE numeric(20,2);
    ALTER TABLE movimientos_caja ALTER COLUMN importe TYPE numeric(20,2);
    ALTER TABLE precios ALTER COLUMN precio TYPE numeric(20,2);
 END IF;
END $$;

ALTER TABLE monedas ADD COLUMN IF NOT EXISTS para_convertir text NOT NULL DEFAULT 'Multiplicar'
    CHECK (para_convertir IN ('Multiplicar','Dividir'));
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS sucursal bigint REFERENCES sucursales;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS moneda_venta bigint REFERENCES monedas,
    ADD COLUMN IF NOT EXISTS condicion_venta text NOT NULL DEFAULT 'Contado'
        CHECK (condicion_venta IN ('Contado','Crédito','Cuotas')),
    ADD COLUMN IF NOT EXISTS cliente_venta bigint REFERENCES clientes,
    ADD COLUMN IF NOT EXISTS moneda_local bigint REFERENCES monedas;
UPDATE empresas SET moneda_local=(SELECT id FROM monedas WHERE codigo='PYG') WHERE moneda_local IS NULL;
UPDATE empresas SET moneda_venta=moneda_local WHERE moneda_venta IS NULL;
ALTER TABLE empresas ALTER COLUMN moneda_local SET NOT NULL, ALTER COLUMN moneda_venta SET NOT NULL;

CREATE TABLE IF NOT EXISTS terminos_pago (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, codigo text NOT NULL UNIQUE, nombre text NOT NULL,
 activo boolean NOT NULL DEFAULT true, tipo text NOT NULL CHECK(tipo IN ('Crédito','Cuotas')),
 plazo_dias integer, cantidad_cuotas integer,
 version bigint NOT NULL DEFAULT 1, creado_en timestamptz, creado_por text, editado_en timestamptz,
 editado_por text, inactivado_en timestamptz, inactivado_por text,
 CONSTRAINT terminos_pago_plazos_check CHECK ((tipo='Crédito' AND plazo_dias IS NOT NULL AND plazo_dias BETWEEN 0 AND 36500 AND cantidad_cuotas IS NULL)
 OR (tipo='Cuotas' AND cantidad_cuotas IS NOT NULL AND cantidad_cuotas BETWEEN 1 AND 120 AND (plazo_dias IS NULL OR plazo_dias BETWEEN 0 AND 36500)))
);
-- Remove the original v1.4 restriction on the installment term.
ALTER TABLE terminos_pago DROP CONSTRAINT IF EXISTS terminos_pago_check;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='terminos_pago'::regclass AND conname='terminos_pago_plazos_check') THEN
    ALTER TABLE terminos_pago ADD CONSTRAINT terminos_pago_plazos_check CHECK ((tipo='Crédito' AND plazo_dias IS NOT NULL AND plazo_dias BETWEEN 0 AND 36500 AND cantidad_cuotas IS NULL)
 OR (tipo='Cuotas' AND cantidad_cuotas IS NOT NULL AND cantidad_cuotas BETWEEN 1 AND 120 AND (plazo_dias IS NULL OR plazo_dias BETWEEN 0 AND 36500)));
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS termino_cuotas (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, termino bigint NOT NULL REFERENCES terminos_pago,
 numero_cuota integer NOT NULL CHECK(numero_cuota BETWEEN 1 AND 120),
 dias_vencimiento integer NOT NULL CHECK(dias_vencimiento BETWEEN 0 AND 36500), UNIQUE(termino,numero_cuota),
 version bigint NOT NULL DEFAULT 1, creado_en timestamptz, creado_por text, editado_en timestamptz,
 editado_por text, inactivado_en timestamptz, inactivado_por text
);
CREATE TABLE IF NOT EXISTS tasas_cambio (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, empresa bigint NOT NULL REFERENCES empresas,
 fecha date NOT NULL, moneda bigint NOT NULL REFERENCES monedas, moneda_local bigint NOT NULL REFERENCES monedas,
 tasa_compra numeric(20,8) NOT NULL CHECK(tasa_compra>0), tasa_venta numeric(20,8) NOT NULL CHECK(tasa_venta>0),
 tasa_caja numeric(20,8) NOT NULL CHECK(tasa_caja>0), activo boolean NOT NULL DEFAULT true,
 version bigint NOT NULL DEFAULT 1, creado_en timestamptz, creado_por text, editado_en timestamptz,
 editado_por text, inactivado_en timestamptz, inactivado_por text,
 UNIQUE(empresa,fecha,moneda), CHECK(moneda<>moneda_local)
);
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='documentos' AND column_name='termino_pago') THEN
    ALTER TABLE documentos DROP CONSTRAINT documentos_condicion_check,
      ADD CONSTRAINT documentos_condicion_check CHECK(condicion IN ('Contado','Crédito','Cuotas')),
      ADD COLUMN termino_pago bigint REFERENCES terminos_pago,
      ADD COLUMN tasa_cambio bigint REFERENCES tasas_cambio,
      ADD COLUMN moneda_local bigint REFERENCES monedas,
      ADD COLUMN tasa_aplicada numeric(20,8),
      ADD COLUMN conversion text CHECK(conversion IN ('Multiplicar','Dividir')),
      ADD COLUMN total_local numeric(20,2);
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS documento_vencimientos (
 documento bigint NOT NULL REFERENCES documentos, numero_cuota integer NOT NULL CHECK(numero_cuota>0),
 vencimiento date NOT NULL, importe numeric(20,2) NOT NULL CHECK(importe>=0), PRIMARY KEY(documento,numero_cuota)
);
INSERT INTO documento_vencimientos(documento,numero_cuota,vencimiento,importe)
 SELECT id,1,vencimiento,total FROM documentos WHERE tipo <> 'Nota de crédito' AND condicion='Crédito' AND vencimiento IS NOT NULL
 ON CONFLICT DO NOTHING;

ALTER TABLE cajas ADD COLUMN IF NOT EXISTS navegador_reserva text,
    ADD COLUMN IF NOT EXISTS reservada_en timestamptz,
    ADD COLUMN IF NOT EXISTS reservada_por text;
CREATE UNIQUE INDEX IF NOT EXISTS caja_reserva_navegador_unica ON cajas(navegador_reserva)
    WHERE navegador_reserva IS NOT NULL;

ALTER TABLE empresas ADD COLUMN IF NOT EXISTS lista_precio bigint REFERENCES listas_precios;
ALTER TABLE sucursales ADD COLUMN IF NOT EXISTS lista_precio bigint REFERENCES listas_precios;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS lista_precio bigint REFERENCES listas_precios;

CREATE TABLE IF NOT EXISTS rangos_seriales (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 caja bigint NOT NULL REFERENCES cajas,
 sucursal bigint NOT NULL REFERENCES sucursales,
 fecha_inicio date NOT NULL, fecha_fin date NOT NULL CHECK(fecha_fin>=fecha_inicio),
 tipo_documento text NOT NULL CHECK(tipo_documento IN ('Factura','Nota de crédito')),
 numero_inicial integer NOT NULL CHECK(numero_inicial BETWEEN 1 AND 9999999),
 numero_final integer NOT NULL CHECK(numero_final BETWEEN numero_inicial AND 9999999),
 numero_actual integer NOT NULL CHECK(numero_actual BETWEEN numero_inicial-1 AND numero_final),
 timbrado text NOT NULL CHECK(timbrado ~ '^[0-9]+$'),
 prefijo text NOT NULL,
 activo boolean NOT NULL DEFAULT true,
 version bigint NOT NULL DEFAULT 1, creado_en timestamptz, creado_por text, editado_en timestamptz,
 editado_por text, inactivado_en timestamptz, inactivado_por text
);
CREATE INDEX IF NOT EXISTS rangos_seriales_busqueda ON rangos_seriales(caja,sucursal,tipo_documento,fecha_inicio)
    WHERE activo;

ALTER TABLE documentos ADD COLUMN IF NOT EXISTS caja_emision bigint REFERENCES cajas,
    ADD COLUMN IF NOT EXISTS rango_serial bigint REFERENCES rangos_seriales,
    ADD COLUMN IF NOT EXISTS numero_legal text,
    ADD COLUMN IF NOT EXISTS inicio_timbrado date,
    ADD COLUMN IF NOT EXISTS fin_timbrado date,
    ADD COLUMN IF NOT EXISTS aprobado boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS asiento_generado boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS documentos_numero_legal_unico
    ON documentos(sucursal,tipo,timbrado,numero_legal) WHERE rango_serial IS NOT NULL;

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
        NEW.numero_actual := NEW.numero_inicial-1;
    ELSIF OLD.numero_actual>=OLD.numero_inicial THEN
        IF (NEW.caja,NEW.sucursal,NEW.tipo_documento,NEW.timbrado,NEW.prefijo,NEW.numero_inicial,NEW.fecha_inicio)
           IS DISTINCT FROM (OLD.caja,OLD.sucursal,OLD.tipo_documento,OLD.timbrado,OLD.prefijo,OLD.numero_inicial,OLD.fecha_inicio) THEN
            RAISE EXCEPTION 'El rango ya fue utilizado. Creá un rango nuevo para cambiar sus datos de emisión.';
        END IF;
        NEW.numero_actual := OLD.numero_actual;
    ELSE
        NEW.numero_actual := NEW.numero_inicial-1;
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

DROP TRIGGER IF EXISTS rangos_seriales_validar ON rangos_seriales;
CREATE TRIGGER rangos_seriales_validar
    BEFORE INSERT OR UPDATE ON rangos_seriales FOR EACH ROW EXECUTE FUNCTION validar_rango_serial();

CREATE OR REPLACE FUNCTION numerar_documento() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    serie rangos_seriales%ROWTYPE;
    tipo_rango text;
BEGIN
    IF NEW.tipo='Compra' THEN
        RETURN NEW;
    END IF;
    tipo_rango := CASE WHEN NEW.tipo='Venta' THEN 'Factura' ELSE 'Nota de crédito' END;
    SELECT r.* INTO serie FROM rangos_seriales r
        JOIN cajas c ON c.id=r.caja JOIN computadoras e ON e.id=c.computadora
        JOIN sucursales s ON s.id=e.sucursal AND s.id=r.sucursal
        WHERE r.caja=NEW.caja_emision AND r.sucursal=NEW.sucursal AND r.tipo_documento=tipo_rango
          AND r.activo AND NEW.emision BETWEEN r.fecha_inicio AND r.fecha_fin
          AND s.codigo ~ '^[0-9]{1,3}$' AND c.punto_expedicion ~ '^[0-9]{1,3}$'
          AND r.prefijo=lpad(s.codigo,3,'0')||'-'||lpad(c.punto_expedicion,3,'0')
        FOR UPDATE OF r;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No hay un rango vigente de % para esta caja y sucursal.',tipo_rango;
    END IF;
    IF serie.numero_actual>=serie.numero_final THEN
        RAISE EXCEPTION 'El rango de % está agotado.',tipo_rango;
    END IF;
    UPDATE rangos_seriales SET numero_actual=numero_actual+1 WHERE id=serie.id RETURNING * INTO serie;
    UPDATE documentos SET rango_serial=serie.id,numero=serie.numero_actual::text,
        numero_legal=serie.prefijo||'-'||lpad(serie.numero_actual::text,7,'0'),
        timbrado=serie.timbrado,inicio_timbrado=serie.fecha_inicio,fin_timbrado=serie.fecha_fin
        WHERE id=NEW.id;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS documentos_numerar ON documentos;
CREATE TRIGGER documentos_numerar AFTER INSERT ON documentos
    FOR EACH ROW EXECUTE FUNCTION numerar_documento();

UPDATE documentos SET numero_legal=numero WHERE tipo='Compra' AND numero_legal IS NULL AND numero IS NOT NULL;

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS deposito_venta bigint REFERENCES depositos;
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS logo_url text;

-- Documentos manuales de inventario y su vínculo con el kardex.
CREATE TABLE IF NOT EXISTS causas_stock (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 codigo text NOT NULL UNIQUE CHECK(btrim(codigo) <> ''),
 descripcion text NOT NULL CHECK(btrim(descripcion) <> ''),
 activo boolean NOT NULL DEFAULT true,
 version bigint NOT NULL DEFAULT 1,
 creado_en timestamptz, creado_por text, editado_en timestamptz, editado_por text,
 inactivado_en timestamptz, inactivado_por text
);
CREATE UNIQUE INDEX IF NOT EXISTS depositos_id_sucursal ON depositos(id,sucursal);
CREATE TABLE IF NOT EXISTS documentos_stock (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tipo text NOT NULL CHECK(tipo IN ('Entrada','Salida','Traslado')),
 fecha date NOT NULL DEFAULT current_date,
 sucursal bigint NOT NULL REFERENCES sucursales,
 deposito bigint NOT NULL,
 sucursal_destino bigint REFERENCES sucursales,
 deposito_destino bigint,
 causa bigint NOT NULL REFERENCES causas_stock,
 aprobado boolean NOT NULL DEFAULT false,
 anulado boolean NOT NULL DEFAULT false,
 version bigint NOT NULL DEFAULT 1,
 creado_en timestamptz NOT NULL DEFAULT now(), creado_por bigint NOT NULL REFERENCES usuarios,
 editado_en timestamptz, editado_por bigint REFERENCES usuarios,
 aprobado_en timestamptz, aprobado_por bigint REFERENCES usuarios,
 desaprobado_en timestamptz, desaprobado_por bigint REFERENCES usuarios,
 anulado_en timestamptz, anulado_por bigint REFERENCES usuarios,
 FOREIGN KEY(deposito,sucursal) REFERENCES depositos(id,sucursal),
 FOREIGN KEY(deposito_destino,sucursal_destino) REFERENCES depositos(id,sucursal) MATCH FULL,
 CHECK((tipo='Traslado' AND deposito_destino IS NOT NULL AND deposito_destino<>deposito)
       OR (tipo<>'Traslado' AND deposito_destino IS NULL)),
 CHECK(NOT anulado OR aprobado)
);
CREATE INDEX IF NOT EXISTS documentos_stock_tipo_id ON documentos_stock(tipo,id DESC);
CREATE TABLE IF NOT EXISTS documentos_stock_detalle (
 documento bigint NOT NULL REFERENCES documentos_stock,
 articulo bigint NOT NULL REFERENCES articulos,
 cantidad numeric(18,3) NOT NULL CHECK(cantidad > 0 AND cantidad <> 'NaN'::numeric),
 creado_en timestamptz NOT NULL DEFAULT now(), creado_por bigint NOT NULL REFERENCES usuarios,
 editado_en timestamptz, editado_por bigint REFERENCES usuarios,
 PRIMARY KEY(documento,articulo)
);
ALTER TABLE movimientos_stock ADD COLUMN IF NOT EXISTS documento_stock bigint REFERENCES documentos_stock;
CREATE INDEX IF NOT EXISTS movimientos_stock_documento_stock ON movimientos_stock(documento_stock)
    WHERE documento_stock IS NOT NULL;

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

CREATE OR REPLACE FUNCTION proteger_detalle_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    cabecera documentos_stock%ROWTYPE;
BEGIN
    IF TG_OP='UPDATE' AND (NEW.documento,NEW.articulo) IS DISTINCT FROM (OLD.documento,OLD.articulo) THEN
        RAISE EXCEPTION 'No se puede cambiar la identificación de la línea.';
    END IF;
    SELECT * INTO cabecera FROM documentos_stock
        WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.documento ELSE NEW.documento END FOR UPDATE;
    IF cabecera.aprobado OR cabecera.anulado THEN
        RAISE EXCEPTION 'El detalle está bloqueado porque el documento está aprobado o anulado.';
    END IF;
    IF TG_OP='DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION aplicar_documento_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    factor integer;
    movimiento record;
    etiqueta text;
BEGIN
    factor := (NEW.aprobado AND NOT NEW.anulado)::integer - (OLD.aprobado AND NOT OLD.anulado)::integer;
    IF factor=0 THEN
        RETURN NEW;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM documentos_stock_detalle WHERE documento=NEW.id) THEN
        RAISE EXCEPTION 'Agregá al menos un artículo antes de aprobar.';
    END IF;
    IF factor>0 AND EXISTS(
        SELECT 1 FROM documentos_stock_detalle l JOIN articulos a ON a.id=l.articulo
        WHERE l.documento=NEW.id AND NOT (a.activo AND a.controla_stock)
    ) THEN
        RAISE EXCEPTION 'El documento contiene artículos inactivos o sin control de stock.';
    END IF;
    etiqueta := NEW.tipo || ' de stock · ' || CASE WHEN NEW.anulado THEN 'Anulación'
        WHEN factor<0 THEN 'Desaprobación' ELSE 'Aprobación' END;
    FOR movimiento IN
        SELECT x.deposito,l.articulo,a.codigo,x.signo*l.cantidad*factor delta
        FROM documentos_stock_detalle l JOIN articulos a ON a.id=l.articulo
        CROSS JOIN LATERAL (VALUES
            (NEW.deposito,CASE WHEN NEW.tipo='Entrada' THEN 1 ELSE -1 END),
            (NEW.deposito_destino,1)
        ) x(deposito,signo)
        WHERE l.documento=NEW.id AND x.deposito IS NOT NULL
        ORDER BY l.articulo,x.deposito
    LOOP
        INSERT INTO stock(deposito,articulo) VALUES(movimiento.deposito,movimiento.articulo)
            ON CONFLICT DO NOTHING;
        UPDATE stock SET cantidad=cantidad+movimiento.delta,revision=revision+1
            WHERE deposito=movimiento.deposito AND articulo=movimiento.articulo
            AND cantidad+movimiento.delta>=0;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Stock insuficiente para el artículo % en el depósito %.',
                movimiento.codigo,(SELECT nombre FROM depositos WHERE id=movimiento.deposito);
        END IF;
        INSERT INTO movimientos_stock(deposito,articulo,cantidad,usuario,concepto,documento_stock)
            VALUES(movimiento.deposito,movimiento.articulo,movimiento.delta,NEW.editado_por,etiqueta,NEW.id);
    END LOOP;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS proteger_documento_stock ON documentos_stock;
CREATE TRIGGER proteger_documento_stock BEFORE INSERT OR UPDATE OR DELETE ON documentos_stock
    FOR EACH ROW EXECUTE FUNCTION proteger_documento_stock();
DROP TRIGGER IF EXISTS proteger_detalle_stock ON documentos_stock_detalle;
CREATE TRIGGER proteger_detalle_stock BEFORE INSERT OR UPDATE OR DELETE ON documentos_stock_detalle
    FOR EACH ROW EXECUTE FUNCTION proteger_detalle_stock();
DROP TRIGGER IF EXISTS aplicar_documento_stock ON documentos_stock;
CREATE TRIGGER aplicar_documento_stock AFTER UPDATE OF aprobado,anulado ON documentos_stock
    FOR EACH ROW WHEN (OLD.aprobado IS DISTINCT FROM NEW.aprobado OR OLD.anulado IS DISTINCT FROM NEW.anulado)
    EXECUTE FUNCTION aplicar_documento_stock();

-- Las compras anteriores registraban el ingreso durante el guardado.
-- Se conserva ese efecto como una aprobación histórica, sin repetirlo.
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS anulado boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS actualiza_stock boolean,
    ADD COLUMN IF NOT EXISTS version_compra bigint NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS compra_editado_en timestamptz,
    ADD COLUMN IF NOT EXISTS compra_editado_por bigint REFERENCES usuarios,
    ADD COLUMN IF NOT EXISTS compra_aprobado_en timestamptz,
    ADD COLUMN IF NOT EXISTS compra_aprobado_por bigint REFERENCES usuarios,
    ADD COLUMN IF NOT EXISTS compra_desaprobado_en timestamptz,
    ADD COLUMN IF NOT EXISTS compra_desaprobado_por bigint REFERENCES usuarios,
    ADD COLUMN IF NOT EXISTS compra_anulado_en timestamptz,
    ADD COLUMN IF NOT EXISTS compra_anulado_por bigint REFERENCES usuarios;
ALTER TABLE movimientos_stock ADD COLUMN IF NOT EXISTS compra bigint REFERENCES documentos;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM documentos WHERE actualiza_stock IS NULL) THEN
        UPDATE documento_articulos l SET repone=true FROM documentos d
        WHERE d.id=l.documento AND d.tipo='Compra' AND d.actualiza_stock IS NULL
          AND EXISTS (SELECT 1 FROM movimientos_stock m WHERE m.linea_documento=l.id AND m.cantidad>0);
        UPDATE documentos d SET aprobado=true,
            actualiza_stock=EXISTS (SELECT 1 FROM documento_articulos l WHERE l.documento=d.id AND l.repone)
        WHERE d.tipo='Compra' AND d.actualiza_stock IS NULL;
        UPDATE movimientos_stock m SET compra=l.documento,linea_documento=NULL
        FROM documento_articulos l JOIN documentos d ON d.id=l.documento
        WHERE m.linea_documento=l.id AND d.tipo='Compra' AND d.actualiza_stock IS NOT NULL;
        UPDATE documentos SET actualiza_stock=false WHERE actualiza_stock IS NULL;
    END IF;
END $$;
ALTER TABLE documentos ALTER COLUMN actualiza_stock SET DEFAULT false,
    ALTER COLUMN actualiza_stock SET NOT NULL;
CREATE INDEX IF NOT EXISTS movimientos_stock_compra ON movimientos_stock(compra) WHERE compra IS NOT NULL;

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

CREATE OR REPLACE FUNCTION proteger_detalle_compra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cabecera record;
BEGIN
    FOR cabecera IN
        SELECT aprobado,anulado FROM documentos WHERE tipo='Compra' AND id IN
        (CASE WHEN TG_OP<>'INSERT' THEN OLD.documento END, CASE WHEN TG_OP<>'DELETE' THEN NEW.documento END)
        ORDER BY id FOR UPDATE
    LOOP
        IF cabecera.aprobado OR cabecera.anulado THEN
            RAISE EXCEPTION 'El detalle de una compra aprobada o anulada no se puede editar.';
        END IF;
    END LOOP;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION aplicar_stock_compra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE factor integer;
    linea record;
    etiqueta text;
BEGIN
    factor := (NEW.aprobado AND NOT NEW.anulado)::integer - (OLD.aprobado AND NOT OLD.anulado)::integer;
    IF factor=0 OR NOT NEW.actualiza_stock THEN RETURN NEW; END IF;
    etiqueta := 'Compra · ' || CASE WHEN NEW.anulado THEN 'Anulación'
        WHEN factor<0 THEN 'Desaprobación' ELSE 'Aprobación' END;
    FOR linea IN SELECT articulo,min(codigo) codigo,sum(cantidad)*factor delta
                 FROM documento_articulos WHERE documento=NEW.id AND repone GROUP BY articulo ORDER BY articulo
    LOOP
        INSERT INTO stock(deposito,articulo) VALUES(NEW.deposito,linea.articulo) ON CONFLICT DO NOTHING;
        UPDATE stock SET cantidad=cantidad+linea.delta,revision=revision+1
        WHERE deposito=NEW.deposito AND articulo=linea.articulo AND cantidad+linea.delta>=0;
        IF NOT FOUND THEN RAISE EXCEPTION 'Stock insuficiente para revertir el artículo %.',linea.codigo; END IF;
        INSERT INTO movimientos_stock(deposito,articulo,cantidad,usuario,concepto,compra)
        VALUES(NEW.deposito,linea.articulo,linea.delta,NEW.compra_editado_por,etiqueta,NEW.id);
    END LOOP;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS compra_proteger_insert ON documentos;
CREATE TRIGGER compra_proteger_insert BEFORE INSERT ON documentos
FOR EACH ROW WHEN (NEW.tipo='Compra') EXECUTE FUNCTION proteger_compra();
DROP TRIGGER IF EXISTS compra_proteger_update ON documentos;
CREATE TRIGGER compra_proteger_update BEFORE UPDATE ON documentos
FOR EACH ROW WHEN (OLD.tipo='Compra' OR NEW.tipo='Compra') EXECUTE FUNCTION proteger_compra();
DROP TRIGGER IF EXISTS compra_proteger_delete ON documentos;
CREATE TRIGGER compra_proteger_delete BEFORE DELETE ON documentos
FOR EACH ROW WHEN (OLD.tipo='Compra') EXECUTE FUNCTION proteger_compra();
DROP TRIGGER IF EXISTS compra_aplicar_stock ON documentos;
CREATE TRIGGER compra_aplicar_stock AFTER UPDATE OF aprobado,anulado ON documentos
FOR EACH ROW WHEN (NEW.tipo='Compra' AND
    (OLD.aprobado IS DISTINCT FROM NEW.aprobado OR OLD.anulado IS DISTINCT FROM NEW.anulado))
EXECUTE FUNCTION aplicar_stock_compra();
DROP TRIGGER IF EXISTS compra_proteger_articulos ON documento_articulos;
CREATE TRIGGER compra_proteger_articulos BEFORE INSERT OR UPDATE OR DELETE ON documento_articulos
FOR EACH ROW EXECUTE FUNCTION proteger_detalle_compra();
DROP TRIGGER IF EXISTS compra_proteger_pagos ON documento_pagos;
CREATE TRIGGER compra_proteger_pagos BEFORE INSERT OR UPDATE OR DELETE ON documento_pagos
FOR EACH ROW EXECUTE FUNCTION proteger_detalle_compra();
DROP TRIGGER IF EXISTS compra_proteger_vencimientos ON documento_vencimientos;
CREATE TRIGGER compra_proteger_vencimientos BEFORE INSERT OR UPDATE OR DELETE ON documento_vencimientos
FOR EACH ROW EXECUTE FUNCTION proteger_detalle_compra();

-- Unidad registrada en cada línea para conservar el significado de la cantidad.
ALTER TABLE documento_articulos ADD COLUMN IF NOT EXISTS unidad text;
ALTER TABLE documentos_stock_detalle ADD COLUMN IF NOT EXISTS unidad text;
ALTER TABLE conteo_articulos ADD COLUMN IF NOT EXISTS unidad text;

DO $$
DECLARE
    guard record;
    guard_command text;
    guards text[] := ARRAY[]::text[];
BEGIN
    IF EXISTS (SELECT 1 FROM documento_articulos WHERE unidad IS NULL) THEN
        -- Identificar el protector por función, incluso si se instaló con otro nombre.
        FOR guard IN
            SELECT tgname, tgenabled FROM pg_trigger
            WHERE tgrelid='documento_articulos'::regclass AND NOT tgisinternal
              AND tgfoid='proteger_detalle_compra()'::regprocedure AND tgenabled<>'D'
        LOOP
            EXECUTE format('ALTER TABLE documento_articulos DISABLE TRIGGER %I', guard.tgname);
            guards := array_append(guards, format('ALTER TABLE documento_articulos ENABLE %sTRIGGER %I',
                CASE guard.tgenabled WHEN 'A' THEN 'ALWAYS ' WHEN 'R' THEN 'REPLICA ' ELSE '' END, guard.tgname));
        END LOOP;
        UPDATE documento_articulos l SET unidad=a.unidad FROM articulos a WHERE l.articulo=a.id AND l.unidad IS NULL;
        FOREACH guard_command IN ARRAY guards LOOP
            EXECUTE guard_command;
        END LOOP;
    END IF;
    IF EXISTS (SELECT 1 FROM documentos_stock_detalle WHERE unidad IS NULL) THEN
        ALTER TABLE documentos_stock_detalle DISABLE TRIGGER proteger_detalle_stock;
        UPDATE documentos_stock_detalle l SET unidad=a.unidad FROM articulos a WHERE l.articulo=a.id AND l.unidad IS NULL;
        ALTER TABLE documentos_stock_detalle ENABLE TRIGGER proteger_detalle_stock;
    END IF;
    UPDATE conteo_articulos l SET unidad=a.unidad FROM articulos a WHERE l.articulo=a.id AND l.unidad IS NULL;
END $$;

ALTER TABLE documento_articulos ALTER COLUMN unidad SET NOT NULL;
ALTER TABLE documentos_stock_detalle ALTER COLUMN unidad SET NOT NULL;
ALTER TABLE conteo_articulos ALTER COLUMN unidad SET NOT NULL;

CREATE OR REPLACE FUNCTION asignar_unidad_articulo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME='documento_articulos' THEN
        IF NEW.origen IS NOT NULL THEN
            SELECT unidad INTO NEW.unidad FROM documento_articulos WHERE id=NEW.origen AND articulo=NEW.articulo;
        END IF;
    END IF;
    IF NEW.unidad IS NULL THEN
        SELECT unidad INTO NEW.unidad FROM articulos WHERE id=NEW.articulo;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS asignar_unidad_articulo ON documento_articulos;
CREATE TRIGGER asignar_unidad_articulo BEFORE INSERT ON documento_articulos
FOR EACH ROW EXECUTE FUNCTION asignar_unidad_articulo();
DROP TRIGGER IF EXISTS asignar_unidad_articulo ON documentos_stock_detalle;
CREATE TRIGGER asignar_unidad_articulo BEFORE INSERT ON documentos_stock_detalle
FOR EACH ROW EXECUTE FUNCTION asignar_unidad_articulo();
DROP TRIGGER IF EXISTS asignar_unidad_articulo ON conteo_articulos;
CREATE TRIGGER asignar_unidad_articulo BEFORE INSERT ON conteo_articulos
FOR EACH ROW EXECUTE FUNCTION asignar_unidad_articulo();
