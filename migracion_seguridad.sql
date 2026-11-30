CREATE TABLE IF NOT EXISTS public.seguridad_perfiles (
 empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
 id bigint GENERATED ALWAYS AS IDENTITY,
 codigo text NOT NULL, nombre text NOT NULL, activo boolean NOT NULL DEFAULT true,
 modo text NOT NULL DEFAULT 'controlado' CHECK (modo IN ('controlado','total')),
 politica jsonb NOT NULL DEFAULT '{}',
 creado_en timestamptz NOT NULL DEFAULT now(), creado_por bigint NOT NULL,
 actualizado_en timestamptz, actualizado_por bigint,
 PRIMARY KEY (empresa_id,id), UNIQUE (empresa_id,codigo)
);
CREATE TABLE IF NOT EXISTS public.seguridad_asignaciones (
 empresa_id bigint NOT NULL DEFAULT public.nawa_empresa(),
 usuario bigint NOT NULL, perfil bigint NOT NULL, prioridad integer NOT NULL CHECK (prioridad>0),
 PRIMARY KEY (empresa_id,usuario,perfil), UNIQUE (empresa_id,usuario,prioridad),
 FOREIGN KEY (empresa_id,usuario) REFERENCES public.usuarios(empresa_id,id) ON DELETE CASCADE,
 FOREIGN KEY (empresa_id,perfil) REFERENCES public.seguridad_perfiles(empresa_id,id)
);
CREATE TABLE IF NOT EXISTS public.seguridad_auditoria (
 empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
 id bigint GENERATED ALWAYS AS IDENTITY,
 recurso text NOT NULL, registro bigint NOT NULL, accion text NOT NULL, actor bigint NOT NULL,
 fecha timestamptz NOT NULL DEFAULT now(), anterior jsonb, nuevo jsonb,
 PRIMARY KEY (empresa_id,id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['seguridad_perfiles','seguridad_asignaciones','seguridad_auditoria'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS nawa_empresa ON public.%I',t);
  EXECUTE format('CREATE POLICY nawa_empresa ON public.%I TO nawa_operativo USING (empresa_id=public.nawa_empresa()) WITH CHECK (empresa_id=public.nawa_empresa())',t);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.seguridad_perfiles,public.seguridad_asignaciones TO nawa_operativo;
GRANT SELECT,INSERT ON public.seguridad_auditoria TO nawa_operativo;
GRANT USAGE ON SEQUENCE public.seguridad_perfiles_id_seq,public.seguridad_auditoria_id_seq TO nawa_operativo;
