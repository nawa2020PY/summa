ALTER TABLE IF EXISTS public.opciones ADD COLUMN IF NOT EXISTS stock_permite_salida_costo_cero boolean NOT NULL DEFAULT false;
