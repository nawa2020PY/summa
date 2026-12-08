ALTER TABLE public.documentos
    ADD COLUMN IF NOT EXISTS cuenta_pagar_aplicada bigint,
    ADD COLUMN IF NOT EXISTS credito_proveedor_aplicado bigint REFERENCES public.documentos(id),
    ADD COLUMN IF NOT EXISTS importe_credito_proveedor numeric(20,4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cuenta_saldo_proveedor_aplicada bigint;
ALTER TABLE public.documento_articulos ADD COLUMN IF NOT EXISTS cuenta_iva_compra_aplicada bigint;
ALTER TABLE public.opciones ADD COLUMN IF NOT EXISTS cuenta_saldo_proveedor bigint;
CREATE INDEX IF NOT EXISTS documentos_credito_proveedor_idx
    ON public.documentos(credito_proveedor_aplicado) WHERE credito_proveedor_aplicado IS NOT NULL;

DO $$
DECLARE
    destino record;
BEGIN
    FOR destino IN SELECT * FROM (VALUES
        ('documentos','cuenta_pagar_aplicada'),
        ('documentos','cuenta_saldo_proveedor_aplicada'),
        ('documento_articulos','cuenta_iva_compra_aplicada'),
        ('opciones','cuenta_saldo_proveedor')
    ) AS campos(tabla,columna)
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint
            WHERE conrelid=to_regclass('public.'||destino.tabla)
              AND conname=destino.tabla||'_'||destino.columna||'_fk') THEN
            EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (empresa_id,%I)
                REFERENCES public.cuentas_contables(empresa_id,id)',
                destino.tabla,destino.tabla||'_'||destino.columna||'_fk',destino.columna);
        END IF;
    END LOOP;
END $$;

INSERT INTO public.cuentas_contables
    (empresa_id,codigo,nombre,padre,clase,naturaleza,imputable,requiere_tercero)
SELECT empresa_id,'1.1.02.10','Saldos a favor con proveedores',id,'activo','deudora',true,true
FROM public.cuentas_contables
WHERE empresa_id=1 AND codigo='1.1.02' AND activo AND NOT imputable
  AND clase='activo' AND naturaleza='deudora'
ON CONFLICT (empresa_id,codigo) DO NOTHING;

UPDATE public.opciones AS o SET cuenta_saldo_proveedor=c.id
FROM public.cuentas_contables AS c
WHERE o.empresa_id=1 AND o.cuenta_saldo_proveedor IS NULL AND c.empresa_id=o.empresa_id
  AND c.codigo='1.1.02.10' AND c.nombre='Saldos a favor con proveedores' AND c.clase='activo'
  AND c.naturaleza='deudora' AND c.activo AND c.imputable AND c.requiere_tercero;

ALTER TABLE public.documento_articulos
    ADD COLUMN IF NOT EXISTS descuento_comercial_nc boolean NOT NULL DEFAULT false
    CHECK (NOT descuento_comercial_nc OR (origen IS NOT NULL AND NOT repone));
