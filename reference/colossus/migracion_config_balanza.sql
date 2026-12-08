-- Alcance (empresa/sucursal) y tipo de código de barras de balanza (peso/importe).
ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS venta_config_balanza text NOT NULL DEFAULT 'empresa';

ALTER TABLE public.opciones
    DROP CONSTRAINT IF EXISTS opciones_venta_config_balanza_check;
ALTER TABLE public.opciones
    ADD CONSTRAINT opciones_venta_config_balanza_check
        CHECK (venta_config_balanza IN ('empresa', 'sucursal'));

ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS venta_tipo_codigo_balanza text NOT NULL DEFAULT 'peso';

ALTER TABLE public.opciones
    DROP CONSTRAINT IF EXISTS opciones_venta_tipo_codigo_balanza_check;
ALTER TABLE public.opciones
    ADD CONSTRAINT opciones_venta_tipo_codigo_balanza_check
        CHECK (venta_tipo_codigo_balanza IN ('peso', 'importe'));

ALTER TABLE public.sucursales
    ADD COLUMN IF NOT EXISTS tipo_codigo_balanza text NOT NULL DEFAULT 'peso';

ALTER TABLE public.sucursales
    DROP CONSTRAINT IF EXISTS sucursales_tipo_codigo_balanza_check;
ALTER TABLE public.sucursales
    ADD CONSTRAINT sucursales_tipo_codigo_balanza_check
        CHECK (tipo_codigo_balanza IN ('peso', 'importe'));

COMMENT ON COLUMN public.opciones.venta_config_balanza IS
    'Alcance de la configuración de balanza: empresa o sucursal.';
COMMENT ON COLUMN public.opciones.venta_tipo_codigo_balanza IS
    'Tipo de código de barras de balanza a nivel empresa: peso o importe.';
COMMENT ON COLUMN public.sucursales.tipo_codigo_balanza IS
    'Tipo de código de barras de balanza de la sucursal: peso o importe.';
