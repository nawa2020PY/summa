DO $carga$
DECLARE
    empresa_destino constant bigint := 1;
    cuenta record;
    existente record;
    padre_id bigint;
    insertadas integer := 0;
BEGIN
    PERFORM 1 FROM public.empresas WHERE id=empresa_destino FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No se encontró la empresa %.', empresa_destino;
    END IF;

    LOCK TABLE public.cuentas_contables IN SHARE ROW EXCLUSIVE MODE;
    FOR cuenta IN
        SELECT * FROM (VALUES
        ('1', 'Activo', NULL, 'activo', 'deudora', false, false, false, false),
        ('1.1', 'Activo corriente', '1', 'activo', 'deudora', false, false, false, false),
        ('1.1.01', 'Disponibilidades', '1.1', 'activo', 'deudora', false, false, false, false),
        ('1.1.01.01', 'Caja PYG', '1.1.01', 'activo', 'deudora', true, false, false, false),
        ('1.1.01.02', 'Caja USD', '1.1.01', 'activo', 'deudora', true, false, false, false),
        ('1.1.01.03', 'Bancos PYG', '1.1.01', 'activo', 'deudora', true, false, false, false),
        ('1.1.01.04', 'Bancos USD', '1.1.01', 'activo', 'deudora', true, false, false, false),
        ('1.1.01.05', 'Valores a depositar', '1.1.01', 'activo', 'deudora', true, false, false, false),
        ('1.1.01.06', 'Cobros por tarjetas a acreditar', '1.1.01', 'activo', 'deudora', true, false, false, false),
        ('1.1.02', 'Créditos y anticipos', '1.1', 'activo', 'deudora', false, false, false, false),
        ('1.1.02.01', 'Clientes locales', '1.1.02', 'activo', 'deudora', true, true, false, false),
        ('1.1.02.02', 'Clientes del exterior', '1.1.02', 'activo', 'deudora', true, true, false, false),
        ('1.1.02.03', 'Anticipos a proveedores', '1.1.02', 'activo', 'deudora', true, true, false, false),
        ('1.1.02.04', 'IVA crédito fiscal 10 %', '1.1.02', 'activo', 'deudora', true, false, false, false),
        ('1.1.02.05', 'IVA crédito fiscal 5 %', '1.1.02', 'activo', 'deudora', true, false, false, false),
        ('1.1.02.06', 'Anticipos y retenciones de IRE', '1.1.02', 'activo', 'deudora', true, false, false, false),
        ('1.1.02.07', 'Retenciones de IVA a favor', '1.1.02', 'activo', 'deudora', true, false, false, false),
        ('1.1.03', 'Existencias', '1.1', 'activo', 'deudora', false, false, false, false),
        ('1.1.03.01', 'Hardware y equipamiento para la venta', '1.1.03', 'activo', 'deudora', true, false, false, false),
        ('1.1.03.02', 'Repuestos y accesorios para la venta', '1.1.03', 'activo', 'deudora', true, false, false, false),
        ('1.1.04', 'Servicios pagados por adelantado', '1.1', 'activo', 'deudora', true, false, false, false),
        ('1.2', 'Activo no corriente', '1', 'activo', 'deudora', false, false, false, false),
        ('1.2.01', 'Propiedad, planta y equipo', '1.2', 'activo', 'deudora', false, false, false, false),
        ('1.2.01.01', 'Equipos informáticos de uso interno', '1.2.01', 'activo', 'deudora', true, false, false, false),
        ('1.2.01.02', 'Muebles y equipos de oficina', '1.2.01', 'activo', 'deudora', true, false, false, false),
        ('1.2.01.03', 'Depreciación acumulada de equipos informáticos', '1.2.01', 'activo', 'acreedora', true, false, false, false),
        ('1.2.01.04', 'Depreciación acumulada de muebles y equipos', '1.2.01', 'activo', 'acreedora', true, false, false, false),
        ('1.2.02', 'Activos intangibles', '1.2', 'activo', 'deudora', false, false, false, false),
        ('1.2.02.01', 'Software e intangibles capitalizados', '1.2.02', 'activo', 'deudora', true, false, false, false),
        ('1.2.02.02', 'Amortización acumulada de intangibles', '1.2.02', 'activo', 'acreedora', true, false, false, false),
        ('2', 'Pasivo', NULL, 'pasivo', 'acreedora', false, false, false, false),
        ('2.1', 'Pasivo corriente', '2', 'pasivo', 'acreedora', false, false, false, false),
        ('2.1.01', 'Obligaciones comerciales', '2.1', 'pasivo', 'acreedora', false, false, false, false),
        ('2.1.01.01', 'Proveedores locales', '2.1.01', 'pasivo', 'acreedora', true, true, false, false),
        ('2.1.01.02', 'Proveedores del exterior', '2.1.01', 'pasivo', 'acreedora', true, true, false, false),
        ('2.1.01.03', 'Anticipos de clientes e ingresos diferidos', '2.1.01', 'pasivo', 'acreedora', true, true, false, false),
        ('2.1.01.04', 'Cheques propios diferidos a pagar', '2.1.01', 'pasivo', 'acreedora', true, false, false, false),
        ('2.1.02', 'Obligaciones fiscales y laborales', '2.1', 'pasivo', 'acreedora', false, false, false, false),
        ('2.1.02.01', 'IVA débito fiscal 10 %', '2.1.02', 'pasivo', 'acreedora', true, false, false, false),
        ('2.1.02.02', 'IVA débito fiscal 5 %', '2.1.02', 'pasivo', 'acreedora', true, false, false, false),
        ('2.1.02.03', 'IVA por pagar', '2.1.02', 'pasivo', 'acreedora', true, false, false, false),
        ('2.1.02.04', 'IRE por pagar', '2.1.02', 'pasivo', 'acreedora', true, false, false, false),
        ('2.1.02.05', 'Retenciones tributarias por pagar', '2.1.02', 'pasivo', 'acreedora', true, false, false, false),
        ('2.1.02.06', 'Sueldos y beneficios por pagar', '2.1.02', 'pasivo', 'acreedora', true, false, false, false),
        ('2.1.02.07', 'Aportes al IPS por pagar', '2.1.02', 'pasivo', 'acreedora', true, false, false, false),
        ('2.1.03', 'Préstamos y cuotas de corto plazo', '2.1', 'pasivo', 'acreedora', true, false, false, false),
        ('2.2', 'Pasivo no corriente', '2', 'pasivo', 'acreedora', false, false, false, false),
        ('2.2.01', 'Préstamos de largo plazo', '2.2', 'pasivo', 'acreedora', true, false, false, false),
        ('3', 'Patrimonio Neto', NULL, 'patrimonio', 'acreedora', false, false, false, false),
        ('3.1', 'Capital aportado', '3', 'patrimonio', 'acreedora', true, false, false, false),
        ('3.2', 'Reservas', '3', 'patrimonio', 'acreedora', true, false, false, false),
        ('3.3', 'Resultados acumulados', '3', 'patrimonio', 'acreedora', true, false, false, false),
        ('3.4', 'Resultado del ejercicio', '3', 'patrimonio', 'acreedora', true, false, false, false),
        ('4', 'Ingresos', NULL, 'ingreso', 'acreedora', false, false, false, false),
        ('4.1', 'Ingresos operativos', '4', 'ingreso', 'acreedora', false, false, false, false),
        ('4.1.01', 'Desarrollo de software a medida', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.02', 'Productos propios y SaaS', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.03', 'Soporte y mantenimiento', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.04', 'Consultoría de procesos y negocios', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.05', 'Implementación de ERP y sistemas', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.06', 'Ciberseguridad y auditoría TI', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.07', 'Venta de hardware y equipamiento', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.08', 'Reventa de licencias y suscripciones', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.09', 'Servicios técnicos de hardware', '4.1', 'ingreso', 'acreedora', true, false, false, true),
        ('4.1.10', 'Devoluciones y descuentos sobre ventas', '4.1', 'ingreso', 'deudora', true, false, false, false),
        ('4.2', 'Ingresos financieros y otros', '4', 'ingreso', 'acreedora', false, false, false, false),
        ('4.2.01', 'Intereses ganados', '4.2', 'ingreso', 'acreedora', true, false, false, false),
        ('4.2.02', 'Ganancias por diferencia de cambio', '4.2', 'ingreso', 'acreedora', true, false, false, false),
        ('4.2.03', 'Otros ingresos', '4.2', 'ingreso', 'acreedora', true, false, false, false),
        ('5', 'Costos', NULL, 'costo', 'deudora', false, false, false, false),
        ('5.1', 'Costos de mercaderías y licencias', '5', 'costo', 'deudora', false, false, false, false),
        ('5.1.01', 'Costo de hardware y equipamiento vendido', '5.1', 'costo', 'deudora', true, false, true, true),
        ('5.1.02', 'Costo de licencias y suscripciones revendidas', '5.1', 'costo', 'deudora', true, false, true, true),
        ('5.2', 'Costos directos de servicios', '5', 'costo', 'deudora', false, false, false, false),
        ('5.2.01', 'Personal técnico directo', '5.2', 'costo', 'deudora', true, false, true, true),
        ('5.2.02', 'Servicios técnicos subcontratados', '5.2', 'costo', 'deudora', true, false, true, true),
        ('5.2.03', 'Infraestructura cloud y licencias de proyectos', '5.2', 'costo', 'deudora', true, false, true, true),
        ('5.2.04', 'Viáticos directos de proyectos', '5.2', 'costo', 'deudora', true, false, true, true),
        ('5.2.05', 'Repuestos y costos de servicio técnico y garantías', '5.2', 'costo', 'deudora', true, false, true, true),
        ('6', 'Gastos', NULL, 'gasto', 'deudora', false, false, false, false),
        ('6.1', 'Gastos de comercialización', '6', 'gasto', 'deudora', false, false, false, false),
        ('6.1.01', 'Comisiones y gastos de venta', '6.1', 'gasto', 'deudora', true, false, true, false),
        ('6.1.02', 'Marketing, publicidad y eventos', '6.1', 'gasto', 'deudora', true, false, true, false),
        ('6.1.03', 'Preventa y gastos de licitación', '6.1', 'gasto', 'deudora', true, false, true, false),
        ('6.2', 'Gastos administrativos', '6', 'gasto', 'deudora', false, false, false, false),
        ('6.2.01', 'Sueldos y cargas sociales de administración', '6.2', 'gasto', 'deudora', true, false, true, false),
        ('6.2.02', 'Honorarios contables y legales', '6.2', 'gasto', 'deudora', true, false, true, false),
        ('6.2.03', 'Alquileres y servicios de oficina', '6.2', 'gasto', 'deudora', true, false, true, false),
        ('6.2.04', 'Reclutamiento y capacitación', '6.2', 'gasto', 'deudora', true, false, true, false),
        ('6.2.05', 'Depreciaciones y amortizaciones', '6.2', 'gasto', 'deudora', true, false, true, false),
        ('6.3', 'Gastos financieros', '6', 'gasto', 'deudora', false, false, false, false),
        ('6.3.01', 'Intereses pagados', '6.3', 'gasto', 'deudora', true, false, false, false),
        ('6.3.02', 'Comisiones bancarias', '6.3', 'gasto', 'deudora', true, false, false, false),
        ('6.3.03', 'Pérdidas por diferencia de cambio', '6.3', 'gasto', 'deudora', true, false, false, false),
        ('6.4', 'Impuesto a la renta del ejercicio', '6', 'gasto', 'deudora', true, false, false, false)
        ) AS plan(codigo,nombre,codigo_padre,clase,naturaleza,imputable,requiere_tercero,
                  requiere_centro_costo,requiere_centro_beneficio)
        ORDER BY length(codigo),codigo
    LOOP
        padre_id := NULL;
        IF cuenta.codigo_padre IS NOT NULL THEN
            SELECT id INTO STRICT padre_id FROM public.cuentas_contables
            WHERE empresa_id=empresa_destino AND codigo=cuenta.codigo_padre;
        END IF;

        SELECT padre,nombre,clase,naturaleza,imputable INTO existente FROM public.cuentas_contables
        WHERE empresa_id=empresa_destino AND codigo=cuenta.codigo;
        IF FOUND THEN
            IF (existente.padre,existente.nombre,existente.clase,existente.naturaleza,existente.imputable)
                IS DISTINCT FROM (padre_id,cuenta.nombre,cuenta.clase,cuenta.naturaleza,cuenta.imputable) THEN
                RAISE EXCEPTION 'El código % ya existe con datos distintos del plan base.', cuenta.codigo;
            END IF;
            CONTINUE;
        END IF;

        INSERT INTO public.cuentas_contables (
            empresa_id,codigo,nombre,padre,clase,naturaleza,imputable,
            requiere_tercero,requiere_centro_costo,requiere_centro_beneficio,activo
        ) VALUES (
            empresa_destino,cuenta.codigo,cuenta.nombre,padre_id,cuenta.clase,cuenta.naturaleza,cuenta.imputable,
            cuenta.requiere_tercero,cuenta.requiere_centro_costo,cuenta.requiere_centro_beneficio,true
        );
        insertadas := insertadas + 1;
    END LOOP;
    RAISE NOTICE 'Empresa %. Cuentas nuevas: %.', empresa_destino, insertadas;
END
$carga$;
