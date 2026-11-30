BEGIN;

DO $carga$
DECLARE
    empresa_destino constant bigint := 1;
    centro record;
    padre_id bigint;
    actual record;
    insertados integer := 0;
    incompatibles text;
BEGIN
    IF to_regclass('public.centros_beneficios') IS NULL THEN
        RAISE EXCEPTION 'Primero ejecutá actualizar-centros-contables.';
    END IF;

    PERFORM 1 FROM public.empresas WHERE id = empresa_destino FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'La empresa % no existe o no está disponible.', empresa_destino;
    END IF;

    FOR centro IN
        SELECT * FROM (VALUES
            (0, 'NEG', 'Unidades de negocio', NULL),
            (1, 'SW', 'Desarrollo e Ingeniería de Sistemas', 'NEG'),
            (1, 'CON', 'Consultoría e Implementación', 'NEG'),
            (1, 'TEC', 'Comercialización de Productos Tecnológicos', 'NEG'),
            (2, 'SW-MED', 'Desarrollo a Medida', 'SW'),
            (2, 'SW-SAAS', 'Productos Propios y SaaS', 'SW'),
            (2, 'SW-SOP', 'Soporte Técnico y Mantenimiento', 'SW'),
            (2, 'CON-PROC', 'Consultoría de Procesos y Negocios', 'CON'),
            (2, 'CON-ERP', 'Implementación de ERP y Sistemas de Terceros', 'CON'),
            (2, 'CON-SEG', 'Ciberseguridad y Auditoría TI', 'CON'),
            (2, 'TEC-HW', 'Venta de Hardware y Equipamiento', 'TEC'),
            (2, 'TEC-LIC', 'Reventa de Licencias y Suscripciones', 'TEC'),
            (2, 'TEC-GAR', 'Servicio Técnico de Hardware', 'TEC')
        ) AS propuesta(nivel, codigo, nombre, codigo_padre)
        ORDER BY nivel, codigo
    LOOP
        padre_id := NULL;
        IF centro.codigo_padre IS NOT NULL THEN
            SELECT id INTO STRICT padre_id
            FROM public.centros_beneficios
            WHERE empresa_id = empresa_destino AND codigo = centro.codigo_padre;
        END IF;

        SELECT nombre, padre, imputable INTO actual
        FROM public.centros_beneficios
        WHERE empresa_id = empresa_destino AND codigo = centro.codigo;

        IF FOUND THEN
            IF actual.nombre IS DISTINCT FROM centro.nombre
                OR actual.padre IS DISTINCT FROM padre_id
                OR actual.imputable IS DISTINCT FROM (centro.nivel = 2) THEN
                RAISE EXCEPTION 'El centro % ya existe con otro nombre, padre o condición de imputación.', centro.codigo;
            END IF;
        ELSE
            INSERT INTO public.centros_beneficios(empresa_id,codigo,nombre,padre,imputable,activo,creado_por)
            VALUES (empresa_destino,centro.codigo,centro.nombre,padre_id,centro.nivel = 2,true,current_user);
            insertados := insertados + 1;
        END IF;
    END LOOP;

    -- Validar también el catálogo preexistente antes de cambiar la configuración.
    WITH RECURSIVE niveles AS (
        SELECT id,codigo,imputable,0 AS nivel FROM public.centros_beneficios
        WHERE empresa_id = empresa_destino AND padre IS NULL
        UNION ALL
        SELECT c.id,c.codigo,c.imputable,n.nivel+1
        FROM public.centros_beneficios c JOIN niveles n ON c.padre = n.id
        WHERE c.empresa_id = empresa_destino
    )
    SELECT string_agg(c.codigo, ', ' ORDER BY c.codigo) INTO incompatibles
    FROM public.centros_beneficios c LEFT JOIN niveles n ON n.id = c.id
    WHERE c.empresa_id = empresa_destino
      AND (n.nivel IS NULL OR n.nivel > 2 OR (c.imputable AND n.nivel <> 2));

    IF incompatibles IS NOT NULL THEN
        RAISE EXCEPTION 'Hay centros incompatibles con el nivel imputable 2: %', incompatibles;
    END IF;

    INSERT INTO public.opciones(empresa_id,alcance_beneficios,nivel_beneficios)
    VALUES (empresa_destino,'empresa',2)
    ON CONFLICT (empresa_id) DO UPDATE
    SET alcance_beneficios = EXCLUDED.alcance_beneficios, nivel_beneficios = EXCLUDED.nivel_beneficios
    WHERE (opciones.alcance_beneficios, opciones.nivel_beneficios)
        IS DISTINCT FROM (EXCLUDED.alcance_beneficios, EXCLUDED.nivel_beneficios);

    RAISE NOTICE 'Empresa %. Centros nuevos: %. Centros de la propuesta ya existentes: %.',
        empresa_destino, insertados, 13 - insertados;
END
$carga$;

COMMIT;
