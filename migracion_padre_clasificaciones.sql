ALTER TABLE public.clasificaciones
    DROP CONSTRAINT IF EXISTS clasificaciones_padre_tipo_clasificacion_fkey;

DO $$
DECLARE
    clasificacion regclass := 'public.clasificaciones'::regclass;
    padre_col smallint;
    id_col smallint;
    empresa_col smallint;
BEGIN
    SELECT attnum INTO STRICT padre_col FROM pg_attribute
    WHERE attrelid=clasificacion AND attname='padre' AND NOT attisdropped;
    SELECT attnum INTO STRICT id_col FROM pg_attribute
    WHERE attrelid=clasificacion AND attname='id' AND NOT attisdropped;
    SELECT attnum INTO empresa_col FROM pg_attribute
    WHERE attrelid=clasificacion AND attname='empresa_id' AND NOT attisdropped;

    IF empresa_col IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid=clasificacion AND confrelid=clasificacion AND contype='f'
              AND conkey=ARRAY[empresa_col,padre_col] AND confkey=ARRAY[empresa_col,id_col]
        ) THEN
            ALTER TABLE public.clasificaciones ADD CONSTRAINT clasificaciones_padre_empresa_fk
                FOREIGN KEY (empresa_id,padre) REFERENCES public.clasificaciones(empresa_id,id);
        END IF;
    ELSIF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid=clasificacion AND confrelid=clasificacion AND contype='f'
          AND conkey=ARRAY[padre_col] AND confkey=ARRAY[id_col]
    ) THEN
        ALTER TABLE public.clasificaciones ADD CONSTRAINT clasificaciones_padre_fk
            FOREIGN KEY (padre) REFERENCES public.clasificaciones(id);
    END IF;
END $$;
