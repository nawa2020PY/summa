DO $anticipos$
DECLARE
    empresa constant bigint := 1;
    grupo_id bigint;
    modelo_id bigint;
    cuenta_id bigint;
    rubro_id bigint;
    dato record;
BEGIN
    PERFORM 1 FROM public.empresas WHERE id=empresa FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No se encontró la empresa 1.';
    END IF;

    SELECT id INTO grupo_id FROM public.cuentas_contables
    WHERE empresa_id=empresa AND codigo='1.1.02' AND clase='activo'
      AND naturaleza='deudora' AND activo AND NOT imputable;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Falta la cuenta agrupadora activa 1.1.02 Créditos y anticipos.';
    END IF;

    SELECT id INTO modelo_id FROM public.modelos_presentacion_contable
    WHERE empresa_id=empresa AND codigo='DNIT-BG' AND tipo='fiscal'
      AND estado_financiero='balance_general' AND version_modelo=1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ejecutá cargar-modelos-dnit para instalar el modelo DNIT-BG.';
    END IF;

    FOR dato IN SELECT * FROM (VALUES
        ('1.1.02.08','Anticipos a proveedores locales','1.01.03.06.01'),
        ('1.1.02.09','Anticipos a proveedores del exterior','1.01.03.06.02')
    ) AS anticipos(codigo,nombre,codigo_rubro)
    LOOP
        SELECT id INTO rubro_id FROM public.rubros_presentacion_contable
        WHERE empresa_id=empresa AND modelo=modelo_id AND codigo=dato.codigo_rubro;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Falta el rubro % del modelo DNIT-BG.',dato.codigo_rubro;
        END IF;

        INSERT INTO public.cuentas_contables
            (empresa_id,codigo,nombre,padre,clase,naturaleza,imputable,requiere_tercero)
        VALUES (empresa,dato.codigo,dato.nombre,grupo_id,'activo','deudora',true,true)
        ON CONFLICT (empresa_id,codigo) DO NOTHING;

        SELECT id INTO cuenta_id FROM public.cuentas_contables
        WHERE empresa_id=empresa AND codigo=dato.codigo AND padre=grupo_id
          AND nombre=dato.nombre AND clase='activo' AND naturaleza='deudora'
          AND activo AND imputable AND requiere_tercero;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'La cuenta % ya existe con otra definición.',dato.codigo;
        END IF;

        INSERT INTO public.cuentas_rubros_presentacion(empresa_id,modelo,cuenta,rubro)
        VALUES (empresa,modelo_id,cuenta_id,rubro_id)
        ON CONFLICT (empresa_id,modelo,cuenta) DO NOTHING;

        IF EXISTS (SELECT 1 FROM public.cuentas_rubros_presentacion
            WHERE empresa_id=empresa AND modelo=modelo_id AND cuenta=cuenta_id AND rubro<>rubro_id) THEN
            RAISE EXCEPTION 'La cuenta % ya tiene otra correspondencia en DNIT-BG.',dato.codigo;
        END IF;
    END LOOP;
END
$anticipos$;
