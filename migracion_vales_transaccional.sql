-- Vales como registro transaccional: aprobado / anulado + auditorías.
ALTER TABLE public.vales
    ADD COLUMN IF NOT EXISTS aprobado boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS anulado boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS editado_en timestamptz,
    ADD COLUMN IF NOT EXISTS editado_por text,
    ADD COLUMN IF NOT EXISTS aprobado_en timestamptz,
    ADD COLUMN IF NOT EXISTS aprobado_por text,
    ADD COLUMN IF NOT EXISTS desaprobado_en timestamptz,
    ADD COLUMN IF NOT EXISTS desaprobado_por text,
    ADD COLUMN IF NOT EXISTS anulado_en timestamptz,
    ADD COLUMN IF NOT EXISTS anulado_por text;

-- Registros ya emitidos quedan desaprobados y no anulados.
UPDATE public.vales
SET aprobado = false,
    anulado = false
WHERE aprobado IS DISTINCT FROM false
   OR anulado IS DISTINCT FROM false;

COMMENT ON COLUMN public.vales.aprobado IS
    'Aprobación transaccional del vale. Desde factura POS se crea desaprobado.';
COMMENT ON COLUMN public.vales.anulado IS
    'Anulación transaccional del vale (solo si estaba aprobado).';
