-- Ejecutar con el propietario de una copia. La transacción se revierte.
CREATE TEMP TABLE nawa_prueba_contexto ON COMMIT DROP AS
SELECT id AS empresa FROM public.empresas ORDER BY id LIMIT 1;

CREATE TEMP TABLE nawa_prueba_segunda ON COMMIT DROP AS
WITH nueva AS (
    INSERT INTO public.empresas(nombre,ruc,direccion,moneda_local,moneda_venta)
    SELECT 'Prueba de aislamiento', 'prueba-' || gen_random_uuid(), 'Prueba', id,id
    FROM public.monedas WHERE codigo='PYG'
    RETURNING id
)
SELECT id AS empresa FROM nueva;

CREATE TEMP TABLE nawa_prueba_admin ON COMMIT DROP AS
WITH nuevo AS (
    INSERT INTO public.usuarios(empresa_id,nombre,usuario,clave_hash,rol)
    SELECT empresa,'Administrador de prueba','prueba-' || gen_random_uuid(),'prueba-admin','Administrador'
    FROM nawa_prueba_contexto RETURNING id
)
SELECT id FROM nuevo;

CREATE TEMP TABLE nawa_prueba_ajeno ON COMMIT DROP AS
WITH nuevo AS (
    INSERT INTO public.usuarios(empresa_id,nombre,usuario,clave_hash,rol)
    SELECT empresa,'Cajero de prueba','prueba-' || gen_random_uuid(),'prueba-segunda','Cajero'
    FROM nawa_prueba_segunda RETURNING id,usuario
)
SELECT id,usuario FROM nuevo;

GRANT SELECT ON nawa_prueba_contexto,nawa_prueba_segunda,nawa_prueba_admin,nawa_prueba_ajeno TO nawa_operativo;
SET LOCAL ROLE nawa_operativo;

DO $$
DECLARE
    primera bigint;
    segunda bigint;
    articulo_ajeno bigint;
    lista_propia bigint;
    cajero_ajeno bigint;
    cajero_propio bigint;
    usuario_prueba text;
    barras_prueba text := 'prueba-' || gen_random_uuid();
BEGIN
    SELECT empresa INTO STRICT primera FROM nawa_prueba_contexto;
    SELECT empresa INTO STRICT segunda FROM nawa_prueba_segunda;
    IF EXISTS (SELECT FROM public.empresas) OR EXISTS (SELECT FROM public.articulos) THEN
        RAISE EXCEPTION 'Se encontraron datos sin una empresa seleccionada.';
    END IF;
    PERFORM set_config('nawa.empresa',segunda::text,true);
    INSERT INTO public.articulos(nombre,barras) VALUES ('Artículo prueba empresa 2',barras_prueba)
        RETURNING id INTO articulo_ajeno;
    IF NOT EXISTS (SELECT FROM public.costos_articulos WHERE articulo=articulo_ajeno) THEN
        RAISE EXCEPTION 'No se creó el costo del artículo en la segunda empresa.';
    END IF;
    PERFORM set_config('nawa.empresa',primera::text,true);
    IF EXISTS (SELECT FROM public.empresas WHERE id=segunda)
       OR EXISTS (SELECT FROM public.articulos WHERE id=articulo_ajeno)
       OR EXISTS (SELECT FROM public.costos_articulos WHERE articulo=articulo_ajeno) THEN
        RAISE EXCEPTION 'La primera empresa puede leer datos de la segunda.';
    END IF;
    UPDATE public.articulos SET nombre='Acceso indebido' WHERE id=articulo_ajeno;
    IF FOUND THEN RAISE EXCEPTION 'La primera empresa modificó un artículo ajeno.'; END IF;
    SELECT id,usuario INTO STRICT cajero_ajeno,usuario_prueba FROM nawa_prueba_ajeno;
    PERFORM set_config('nawa.usuario',(SELECT id::text FROM nawa_prueba_admin),true);
    INSERT INTO public.usuarios(nombre,usuario,clave_hash,rol)
        VALUES ('Cajero de prueba',usuario_prueba,'prueba-primera','Cajero') RETURNING id INTO cajero_propio;
    IF EXISTS (SELECT FROM public.usuarios WHERE id=cajero_ajeno)
       OR (SELECT clave_hash FROM public.nawa_credencial(primera,usuario_prueba)) IS DISTINCT FROM 'prueba-primera'
       OR (SELECT clave_hash FROM public.nawa_credencial(segunda,usuario_prueba)) IS DISTINCT FROM 'prueba-segunda' THEN
        RAISE EXCEPTION 'Los usuarios o sus credenciales no quedaron separados por empresa.';
    END IF;
    PERFORM set_config('nawa.usuario',cajero_propio::text,true);
    BEGIN
        UPDATE public.usuarios SET rol='Administrador' WHERE id=cajero_propio;
        RAISE EXCEPTION 'Un cajero pudo cambiar su rol.';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    INSERT INTO public.articulos(nombre,barras) VALUES ('Artículo prueba empresa 1',barras_prueba);
    INSERT INTO public.listas_precios(nombre,moneda)
        SELECT barras_prueba,id FROM public.monedas WHERE codigo='PYG'
        RETURNING id INTO lista_propia;
    BEGIN
        INSERT INTO public.precios(lista,articulo,precio) VALUES (lista_propia,articulo_ajeno,100);
        RAISE EXCEPTION 'La lista pudo vincular un artículo de otra empresa.';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.articulos(empresa_id,nombre) VALUES (segunda,'Alta indebida');
        RAISE EXCEPTION 'Se permitió insertar un artículo en otra empresa.';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;
