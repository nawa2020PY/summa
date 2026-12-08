DO $$
DECLARE
    destino record;
    campo text;
BEGIN
    FOR destino IN SELECT * FROM (VALUES
        ('proveedores',ARRAY['cuenta_pagar','cuenta_anticipo_proveedor']),
        ('grupos_proveedores',ARRAY['cuenta_pagar','cuenta_anticipo_proveedor']),
        ('articulos',ARRAY['cuenta_costo','cuenta_stock','cuenta_ventas','cuenta_control_compras','cuenta_notas_credito']),
        ('grupos_articulos',ARRAY['cuenta_costo','cuenta_stock','cuenta_ventas','cuenta_control_compras','cuenta_notas_credito']),
        ('tipos_pago',ARRAY['cuenta_forma_pago']),
        ('opciones',ARRAY['cuenta_pagar','cuenta_anticipo_proveedor','cuenta_costo','cuenta_stock','cuenta_ventas',
                          'cuenta_control_compras','cuenta_notas_credito','cuenta_iva_compra_10','cuenta_iva_compra_5']),
        ('documento_articulos',ARRAY['cuenta_compra_aplicada','cuenta_stock_aplicada'])
    ) AS configuracion(tabla,campos)
    LOOP
        FOREACH campo IN ARRAY destino.campos LOOP
            EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS %I bigint',destino.tabla,campo);
            IF NOT EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid=to_regclass('public.'||destino.tabla) AND conname=destino.tabla||'_'||campo||'_fk') THEN
                EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (empresa_id,%I)
                    REFERENCES public.cuentas_contables(empresa_id,id)',destino.tabla,destino.tabla||'_'||campo||'_fk',campo);
            END IF;
        END LOOP;
    END LOOP;
END $$;

ALTER TABLE public.documento_articulos
    ADD COLUMN IF NOT EXISTS centro_costo_compra bigint,
    ADD COLUMN IF NOT EXISTS iva_recuperable_compra boolean NOT NULL DEFAULT true;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.documento_articulos'::regclass
                   AND conname='documento_articulos_ceco_compra_fk') THEN
        ALTER TABLE public.documento_articulos ADD CONSTRAINT documento_articulos_ceco_compra_fk
            FOREIGN KEY (empresa_id,centro_costo_compra) REFERENCES public.centros_costos(empresa_id,id);
    END IF;
END $$;
