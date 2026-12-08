DO $mercaderias$
DECLARE
    empresa constant bigint := 1;
    dato record;
    padre_id bigint;
    cuenta_id bigint;
    modelo_id bigint;
    rubro_id bigint;
BEGIN
    PERFORM 1 FROM public.empresas WHERE id=empresa FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No se encontró la empresa 1.';
    END IF;

    FOR dato IN SELECT * FROM (VALUES
        ('4.1.11','Venta de repuestos y accesorios','4.1','ingreso','acreedora',false),
        ('5.1.03','Costo de repuestos y accesorios vendidos','5.1','costo','deudora',true)
    ) AS altas(codigo,nombre,padre,clase,naturaleza,requiere_centro_costo)
    LOOP
        SELECT id INTO STRICT padre_id FROM public.cuentas_contables
        WHERE empresa_id=empresa AND codigo=dato.padre AND clase=dato.clase AND activo AND NOT imputable;
        INSERT INTO public.cuentas_contables
            (empresa_id,codigo,nombre,padre,clase,naturaleza,imputable,requiere_centro_costo,requiere_centro_beneficio)
        VALUES (empresa,dato.codigo,dato.nombre,padre_id,dato.clase,dato.naturaleza,true,dato.requiere_centro_costo,true)
        ON CONFLICT (empresa_id,codigo) DO NOTHING;
        IF NOT EXISTS (SELECT 1 FROM public.cuentas_contables WHERE empresa_id=empresa
            AND codigo=dato.codigo AND nombre=dato.nombre AND padre=padre_id AND clase=dato.clase
            AND naturaleza=dato.naturaleza AND imputable AND activo) THEN
            RAISE EXCEPTION 'La cuenta % ya existe con otra definición.',dato.codigo;
        END IF;
    END LOOP;

    FOR dato IN SELECT * FROM (VALUES
        ('DNIT-BG','balance_general','1.1.03.01','activo','1.01.04.01.01'),
        ('DNIT-BG','balance_general','1.1.03.02','activo','1.01.04.01.01'),
        ('DNIT-ER','estado_resultados','4.1.07','ingreso','4.01.01'),
        ('DNIT-ER','estado_resultados','4.1.11','ingreso','4.01.01'),
        ('DNIT-ER','estado_resultados','5.1.01','costo','5.01.01'),
        ('DNIT-ER','estado_resultados','5.1.03','costo','5.01.01')
    ) AS vinculos(modelo,estado,cuenta,clase,rubro)
    LOOP
        SELECT id INTO modelo_id FROM public.modelos_presentacion_contable
        WHERE empresa_id=empresa AND codigo=dato.modelo AND tipo='fiscal'
          AND estado_financiero=dato.estado AND version_modelo=1;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Falta % versión 1. Ejecutá cargar-modelos-dnit.',dato.modelo;
        END IF;
        SELECT id INTO cuenta_id FROM public.cuentas_contables
        WHERE empresa_id=empresa AND codigo=dato.cuenta AND clase=dato.clase AND imputable AND activo;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Falta la cuenta activa e imputable % de la empresa 1.',dato.cuenta;
        END IF;
        SELECT id INTO rubro_id FROM public.rubros_presentacion_contable
        WHERE empresa_id=empresa AND modelo=modelo_id AND codigo=dato.rubro;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Falta el rubro % de %.',dato.rubro,dato.modelo;
        END IF;

        INSERT INTO public.cuentas_rubros_presentacion(empresa_id,modelo,cuenta,rubro)
        VALUES (empresa,modelo_id,cuenta_id,rubro_id)
        ON CONFLICT (empresa_id,modelo,cuenta) DO NOTHING;
        IF EXISTS (SELECT 1 FROM public.cuentas_rubros_presentacion
            WHERE empresa_id=empresa AND modelo=modelo_id AND cuenta=cuenta_id AND rubro<>rubro_id) THEN
            RAISE EXCEPTION 'La cuenta % ya tiene otra correspondencia en %.',dato.cuenta,dato.modelo;
        END IF;
    END LOOP;
END
$mercaderias$;
