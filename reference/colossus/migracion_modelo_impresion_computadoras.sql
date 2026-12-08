-- Modelo de impresión de facturas por computadora (A4 / ticket 58 / ticket 80).
ALTER TABLE public.computadoras
    ADD COLUMN IF NOT EXISTS modelo_documento text
        CHECK (modelo_documento IS NULL OR modelo_documento IN ('ticket80', 'ticket58', 'a4'));

UPDATE public.computadoras
SET modelo_documento = CASE papel WHEN 58 THEN 'ticket58' ELSE 'ticket80' END
WHERE modelo_documento IS NULL;

ALTER TABLE public.computadoras
    ALTER COLUMN modelo_documento SET DEFAULT 'ticket80';

ALTER TABLE public.computadoras
    ALTER COLUMN modelo_documento SET NOT NULL;

-- Vista previa en pantalla o disparar impresión al abrir el comprobante.
ALTER TABLE public.computadoras
    ADD COLUMN IF NOT EXISTS modo_impresion text
        CHECK (modo_impresion IS NULL OR modo_impresion IN ('vista_previa', 'directo'));

UPDATE public.computadoras
SET modo_impresion = 'vista_previa'
WHERE modo_impresion IS NULL;

ALTER TABLE public.computadoras
    ALTER COLUMN modo_impresion SET DEFAULT 'vista_previa';

ALTER TABLE public.computadoras
    ALTER COLUMN modo_impresion SET NOT NULL;

-- Mostrar u ocultar la pantalla del comprobante tras imprimir en modo directo.
ALTER TABLE public.computadoras
    ADD COLUMN IF NOT EXISTS mostrar_comprobante text
        CHECK (mostrar_comprobante IS NULL OR mostrar_comprobante IN ('si', 'no'));

UPDATE public.computadoras
SET mostrar_comprobante = 'si'
WHERE mostrar_comprobante IS NULL;

ALTER TABLE public.computadoras
    ALTER COLUMN mostrar_comprobante SET DEFAULT 'si';

ALTER TABLE public.computadoras
    ALTER COLUMN mostrar_comprobante SET NOT NULL;

-- Página de códigos del ticket térmico (ESC/POS), configurable por ticketera.
ALTER TABLE public.computadoras
    ADD COLUMN IF NOT EXISTS pagina_codigo_ticket text
        CHECK (pagina_codigo_ticket IS NULL OR pagina_codigo_ticket IN (
            'cp850', 'cp437', 'cp858', 'windows_1252', 'sin_acentos'));

UPDATE public.computadoras
SET pagina_codigo_ticket = 'cp850'
WHERE pagina_codigo_ticket IS NULL;

ALTER TABLE public.computadoras
    ALTER COLUMN pagina_codigo_ticket SET DEFAULT 'cp850';

ALTER TABLE public.computadoras
    ALTER COLUMN pagina_codigo_ticket SET NOT NULL;
