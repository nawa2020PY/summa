DO $compras$
DECLARE
    empresa constant bigint := 1;
    codigo_cuenta constant text := '1.1.03.03';
    nombre_cuenta constant text := 'Compras facturadas pendientes de recepción';
    grupo_id bigint;
BEGIN
    PERFORM 1 FROM public.empresas WHERE id=empresa FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No se encontró la empresa 1.';
    END IF;

    SELECT id INTO grupo_id FROM public.cuentas_contables
    WHERE empresa_id=empresa AND codigo='1.1.03' AND clase='activo'
      AND naturaleza='deudora' AND activo AND NOT imputable;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Falta la cuenta agrupadora activa 1.1.03 Existencias.';
    END IF;

    INSERT INTO public.cuentas_contables
        (empresa_id,codigo,nombre,padre,clase,naturaleza,imputable)
    VALUES (empresa,codigo_cuenta,nombre_cuenta,grupo_id,'activo','deudora',true)
    ON CONFLICT (empresa_id,codigo) DO NOTHING;

    IF NOT EXISTS (
        SELECT 1 FROM public.cuentas_contables
        WHERE empresa_id=empresa AND codigo=codigo_cuenta AND nombre=nombre_cuenta
          AND padre=grupo_id AND clase='activo' AND naturaleza='deudora'
          AND activo AND imputable AND NOT requiere_tercero
          AND NOT requiere_centro_costo AND NOT requiere_centro_beneficio
    ) THEN
        RAISE EXCEPTION 'La cuenta % ya existe con otra definición.',codigo_cuenta;
    END IF;
END
$compras$;
