DO $ajuste$
DECLARE
    empresa constant bigint := 1;
    dato record;
    cuenta_id bigint;
    modelo_id bigint;
    rubro_id bigint;
BEGIN
    PERFORM 1 FROM public.empresas WHERE id=empresa FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No se encontró la empresa 1.';
    END IF;

    FOR dato IN SELECT * FROM (VALUES
        ('4.1.05','Implementación y ajustes en ERP y sistemas de terceros',true),
        ('2.1.01.03','Anticipos de clientes facturados',true),
        ('6.2.02','Honorarios contables, legales y de gestión administrativa',true),
        ('1.2.02.01','Software propio capitalizado',true),
        ('6.2.03','Alquileres y servicios de oficina',false),
        ('6.2.05','Depreciaciones y amortizaciones',false)
    ) AS cambios(codigo,nombre,imputable)
    LOOP
        SELECT id INTO STRICT cuenta_id FROM public.cuentas_contables
        WHERE empresa_id=empresa AND codigo=dato.codigo;
        IF NOT dato.imputable AND EXISTS (
            SELECT 1 FROM public.cuentas_rubros_presentacion WHERE empresa_id=empresa AND cuenta=cuenta_id
        ) THEN
            RAISE EXCEPTION 'Revisá la correspondencia existente de % antes de convertirla en agrupadora.',dato.codigo;
        END IF;
        UPDATE public.cuentas_contables SET nombre=dato.nombre,imputable=dato.imputable,
            version=version+1,editado_en=now(),editado_por=current_user
        WHERE id=cuenta_id AND (nombre,imputable) IS DISTINCT FROM (dato.nombre,dato.imputable);
    END LOOP;

    FOR dato IN SELECT * FROM (VALUES
        ('6.2.03.01','Alquiler de oficina','6.2.03'),
        ('6.2.03.02','Agua, luz, teléfono e internet','6.2.03'),
        ('6.2.05.01','Depreciación de equipos informáticos','6.2.05'),
        ('6.2.05.02','Depreciación de muebles','6.2.05'),
        ('6.2.05.03','Amortización de software propio','6.2.05'),
        ('6.2.06','Reparación y mantenimiento de equipos propios','6.2'),
        ('6.2.07','Licencias y suscripciones de uso interno','6.2')
    ) AS altas(codigo,nombre,padre)
    LOOP
        SELECT id INTO STRICT cuenta_id FROM public.cuentas_contables
        WHERE empresa_id=empresa AND codigo=dato.padre AND clase='gasto' AND NOT imputable;
        INSERT INTO public.cuentas_contables
            (empresa_id,codigo,nombre,padre,clase,naturaleza,imputable,requiere_centro_costo)
        VALUES (empresa,dato.codigo,dato.nombre,cuenta_id,'gasto','deudora',true,true)
        ON CONFLICT (empresa_id,codigo) DO NOTHING;
        IF NOT EXISTS (SELECT 1 FROM public.cuentas_contables
            WHERE empresa_id=empresa AND codigo=dato.codigo AND nombre=dato.nombre
            AND padre=cuenta_id AND clase='gasto' AND naturaleza='deudora' AND imputable) THEN
            RAISE EXCEPTION 'La cuenta % ya existe con otra definición.',dato.codigo;
        END IF;
    END LOOP;

    FOR dato IN SELECT * FROM (VALUES
        ('1.1.01.06'),('1.1.02.03'),('2.1.01.04'),('2.1.03'),('2.2.01'),
        ('5.2.05'),('6.3.01'),('5.2.01'),('6.2.01'),('2.1.02.06'),('2.1.02.07')
    ) AS bajas(codigo)
    LOOP
        SELECT id INTO STRICT cuenta_id FROM public.cuentas_contables
        WHERE empresa_id=empresa AND codigo=dato.codigo;
        UPDATE public.cuentas_contables SET activo=false,inactivado_en=now(),inactivado_por=current_user,
            version=version+1,editado_en=now(),editado_por=current_user WHERE id=cuenta_id AND activo;
        DELETE FROM public.cuentas_rubros_presentacion c USING public.modelos_presentacion_contable m
        WHERE c.empresa_id=empresa AND c.cuenta=cuenta_id AND m.empresa_id=c.empresa_id AND m.id=c.modelo
          AND m.tipo='fiscal' AND m.version_modelo=1 AND m.codigo IN ('DNIT-BG','DNIT-ER');
    END LOOP;

    FOR dato IN SELECT * FROM (VALUES
        ('DNIT-BG','balance_general','2.1.01.03','2.01.05.01'),
        ('DNIT-BG','balance_general','1.2.02.01','1.02.07'),
        ('DNIT-BG','balance_general','1.2.02.02','1.02.07.99'),
        ('DNIT-ER','estado_resultados','4.1.01','4.09'),
        ('DNIT-ER','estado_resultados','4.1.04','4.09'),
        ('DNIT-ER','estado_resultados','4.1.05','4.09'),
        ('DNIT-ER','estado_resultados','5.2.02','5.09'),
        ('DNIT-ER','estado_resultados','5.2.03','5.09'),
        ('DNIT-ER','estado_resultados','5.2.04','5.09'),
        ('DNIT-ER','estado_resultados','6.2.02','11.04'),
        ('DNIT-ER','estado_resultados','6.2.03.01','11.05'),
        ('DNIT-ER','estado_resultados','6.2.03.02','11.06'),
        ('DNIT-ER','estado_resultados','6.2.05.01','15.01'),
        ('DNIT-ER','estado_resultados','6.2.05.02','15.01'),
        ('DNIT-ER','estado_resultados','6.2.05.03','15.02'),
        ('DNIT-ER','estado_resultados','6.2.06','11.09'),
        ('DNIT-ER','estado_resultados','6.3.02','11.16')
    ) AS vinculos(modelo,estado,cuenta,rubro)
    LOOP
        SELECT id INTO STRICT modelo_id FROM public.modelos_presentacion_contable
        WHERE empresa_id=empresa AND codigo=dato.modelo AND tipo='fiscal'
        AND estado_financiero=dato.estado AND version_modelo=1;
        SELECT id INTO STRICT cuenta_id FROM public.cuentas_contables
        WHERE empresa_id=empresa AND codigo=dato.cuenta AND imputable AND activo;
        SELECT id INTO STRICT rubro_id FROM public.rubros_presentacion_contable
        WHERE empresa_id=empresa AND modelo=modelo_id AND codigo=dato.rubro;
        INSERT INTO public.cuentas_rubros_presentacion(empresa_id,modelo,cuenta,rubro)
        VALUES (empresa,modelo_id,cuenta_id,rubro_id)
        ON CONFLICT (empresa_id,modelo,cuenta) DO NOTHING;
        IF EXISTS (SELECT 1 FROM public.cuentas_rubros_presentacion
            WHERE empresa_id=empresa AND modelo=modelo_id AND cuenta=cuenta_id AND rubro<>rubro_id) THEN
            RAISE EXCEPTION 'La cuenta % ya tiene otra correspondencia en %.',dato.cuenta,dato.modelo;
        END IF;
    END LOOP;
END
$ajuste$;
