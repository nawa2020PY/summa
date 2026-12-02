ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS venta_config_balanza text NOT NULL DEFAULT 'empresa'
        CHECK (venta_config_balanza IN ('empresa', 'sucursal'));

COMMENT ON COLUMN public.opciones.venta_config_balanza IS
    'Alcance de la configuración de balanza: empresa o sucursal.';
