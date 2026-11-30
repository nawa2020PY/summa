SET LOCAL search_path = pg_catalog, public;
LOCK TABLE public.usuarios, public.usuarios_empresas IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.usuarios u LEFT JOIN public.usuarios_empresas a ON a.usuario_id=u.id
        GROUP BY u.id HAVING count(a.usuario_id) <> 1
    ) THEN
        RAISE EXCEPTION 'Cada cuenta existente debe tener exactamente una empresa. Revisá las cuentas sin empresa o compartidas antes de migrar.';
    END IF;
END $$;

ALTER TABLE public.usuarios ADD COLUMN empresa_id bigint REFERENCES public.empresas(id);
UPDATE public.usuarios u
SET empresa_id=a.empresa_id, rol=a.rol, sucursal=a.sucursal, deposito_venta=a.deposito_venta,
    activo=u.activo AND a.activo
FROM public.usuarios_empresas a WHERE a.usuario_id=u.id;

ALTER TABLE public.usuarios
    ALTER COLUMN empresa_id SET NOT NULL,
    ALTER COLUMN empresa_id SET DEFAULT public.nawa_empresa(),
    DROP CONSTRAINT usuarios_usuario_key,
    ADD UNIQUE (empresa_id,usuario),
    ADD UNIQUE (empresa_id,id),
    ADD FOREIGN KEY (empresa_id,sucursal) REFERENCES public.sucursales(empresa,id),
    ADD FOREIGN KEY (empresa_id,deposito_venta) REFERENCES public.depositos(empresa_id,id),
    ADD FOREIGN KEY (deposito_venta,sucursal) REFERENCES public.depositos(id,sucursal),
    ADD CHECK (deposito_venta IS NULL OR sucursal IS NOT NULL);

DO $$
DECLARE
    relacion record;
BEGIN
    FOR relacion IN
        SELECT n.nspname esquema, c.relname tabla, f.oid,
               a.attname usuario, e.attname empresa
        FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=f.conkey[1]
        JOIN pg_attribute e ON e.attrelid=c.oid AND e.attname IN ('empresa_id','empresa')
            AND NOT e.attisdropped
        WHERE f.contype='f' AND f.confrelid='public.usuarios'::regclass
          AND n.nspname='public' AND c.relname<>'usuarios_empresas'
    LOOP
        EXECUTE format(
            'ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I,%I) REFERENCES public.usuarios(empresa_id,id)',
            relacion.esquema,relacion.tabla,'nawa_usuario_' || relacion.oid,
            relacion.empresa,relacion.usuario
        );
    END LOOP;
END $$;

DROP POLICY nawa_usuarios_lectura ON public.usuarios;
DROP POLICY nawa_usuarios_clave ON public.usuarios;
DROP FUNCTION public.nawa_accesos(bigint);
DROP FUNCTION public.nawa_credencial(text);
DROP TABLE public.usuarios_empresas;

CREATE FUNCTION public.nawa_empresas_login()
RETURNS TABLE (id bigint,nombre text) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT e.id,e.nombre FROM public.empresas e WHERE e.activo
$$;

CREATE FUNCTION public.nawa_credencial(bigint,text)
RETURNS TABLE (id bigint,clave_hash text) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT u.id,u.clave_hash FROM public.usuarios u
    JOIN public.empresas e ON e.id=u.empresa_id
    WHERE u.empresa_id=$1 AND u.usuario=$2 AND u.activo AND e.activo
$$;

CREATE FUNCTION public.nawa_admin_empresa() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.usuarios u WHERE u.id=public.nawa_usuario()
          AND u.empresa_id=public.nawa_empresa() AND u.activo AND u.rol='Administrador'
    )
$$;

REVOKE ALL ON FUNCTION public.nawa_empresas_login(), public.nawa_credencial(bigint,text),
    public.nawa_admin_empresa() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nawa_empresas_login(), public.nawa_credencial(bigint,text),
    public.nawa_admin_empresa() TO nawa_operativo;

CREATE POLICY nawa_usuarios_lectura ON public.usuarios FOR SELECT TO nawa_operativo
    USING (empresa_id=public.nawa_empresa());
CREATE POLICY nawa_usuarios_alta ON public.usuarios FOR INSERT TO nawa_operativo
    WITH CHECK (empresa_id=public.nawa_empresa() AND (SELECT public.nawa_admin_empresa()));
CREATE POLICY nawa_usuarios_edicion ON public.usuarios FOR UPDATE TO nawa_operativo
    USING (empresa_id=public.nawa_empresa() AND
           (id=public.nawa_usuario() OR (SELECT public.nawa_admin_empresa())))
    WITH CHECK (empresa_id=public.nawa_empresa());
CREATE POLICY nawa_usuarios_borrado ON public.usuarios FOR DELETE TO nawa_operativo
    USING (empresa_id=public.nawa_empresa() AND id<>public.nawa_usuario()
           AND (SELECT public.nawa_admin_empresa()));

REVOKE UPDATE (clave_hash,version,editado_en,editado_por) ON public.usuarios FROM nawa_operativo;
GRANT INSERT,DELETE ON public.usuarios TO nawa_operativo;
GRANT UPDATE (nombre,usuario,clave_hash,rol,activo,sucursal,deposito_venta,version,
              editado_en,editado_por,inactivado_en,inactivado_por) ON public.usuarios TO nawa_operativo;

CREATE FUNCTION public.nawa_proteger_edicion_usuario() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    IF current_user='nawa_operativo' AND NOT public.nawa_admin_empresa()
       AND (to_jsonb(NEW) - ARRAY['clave_hash','version','editado_en','editado_por'])
           IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['clave_hash','version','editado_en','editado_por']) THEN
        RAISE EXCEPTION 'Solo un administrador puede modificar los permisos y datos de la cuenta.'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER nawa_proteger_edicion_usuario BEFORE UPDATE ON public.usuarios
    FOR EACH ROW EXECUTE FUNCTION public.nawa_proteger_edicion_usuario();
