-- Hammurabi enhancements: owner-scoped activity, document history, and task due dates.
-- Additive only; existing ownership policies on business tables remain unchanged.

ALTER TABLE public.notes
  ADD COLUMN IF NOT EXISTS due_at timestamptz;

CREATE INDEX IF NOT EXISTS notes_lawyer_tasks_due_idx
  ON public.notes (lawyer_id, due_at)
  WHERE is_task = true AND done = false AND due_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL,
  actor_name text,
  target_user_id uuid,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS activity_logs_actor_created_idx
  ON public.activity_logs (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS activity_logs_entity_idx
  ON public.activity_logs (entity_type, entity_id, created_at DESC);

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.activity_logs FROM anon, authenticated;
GRANT SELECT ON public.activity_logs TO authenticated;
GRANT ALL ON public.activity_logs TO service_role;

DROP POLICY IF EXISTS activity_logs_read_owner_or_admin ON public.activity_logs;
CREATE POLICY activity_logs_read_owner_or_admin
  ON public.activity_logs
  FOR SELECT TO authenticated
  USING (actor_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE TABLE IF NOT EXISTS public.document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  lawyer_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  created_by uuid,
  change_type text NOT NULL DEFAULT 'update' CHECK (change_type IN ('initial', 'update', 'restore')),
  name text NOT NULL,
  path text NOT NULL,
  mime text,
  size bigint,
  description text,
  section text NOT NULL,
  client_id uuid,
  case_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_number)
);

CREATE INDEX IF NOT EXISTS document_versions_owner_doc_idx
  ON public.document_versions (lawyer_id, document_id, version_number DESC);

ALTER TABLE public.document_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_versions FROM anon, authenticated;
GRANT SELECT ON public.document_versions TO authenticated;
GRANT ALL ON public.document_versions TO service_role;

DROP POLICY IF EXISTS document_versions_read_owner ON public.document_versions;
CREATE POLICY document_versions_read_owner
  ON public.document_versions
  FOR SELECT TO authenticated
  USING (lawyer_id = auth.uid());

CREATE OR REPLACE FUNCTION public.capture_activity_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_entity_id uuid;
  v_action text;
  v_fields text[] := ARRAY[]::text[];
BEGIN
  -- Service-role mutations are written by explicitly authorized server functions instead.
  IF v_actor IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_action := 'create';
    v_entity_id := NEW.id;
  ELSIF TG_OP = 'UPDATE' THEN
    v_action := 'update';
    v_entity_id := NEW.id;
    SELECT COALESCE(array_agg(n.key ORDER BY n.key), ARRAY[]::text[])
      INTO v_fields
      FROM jsonb_each(to_jsonb(OLD)) AS o(key, value)
      JOIN jsonb_each(to_jsonb(NEW)) AS n(key, value) USING (key)
      WHERE o.value IS DISTINCT FROM n.value
        AND n.key NOT IN ('id', 'lawyer_id', 'created_at');
  ELSE
    v_action := 'delete';
    v_entity_id := OLD.id;
  END IF;

  INSERT INTO public.activity_logs (actor_id, actor_name, action, entity_type, entity_id, metadata)
  VALUES (
    v_actor,
    (SELECT p.full_name FROM public.profiles p WHERE p.id = v_actor),
    v_action,
    TG_TABLE_NAME,
    v_entity_id,
    jsonb_build_object('changed_fields', to_jsonb(v_fields))
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.capture_activity_log() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clients', 'cases', 'documents', 'fees', 'notes', 'hearings', 'profiles', 'user_roles'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON public.%I', t, t);
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.capture_activity_log()',
      t, t
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.log_auth_activity(_action text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR _action NOT IN ('login', 'logout') THEN
    RAISE EXCEPTION 'Authentication required or invalid action';
  END IF;
  INSERT INTO public.activity_logs (actor_id, actor_name, action, entity_type, metadata)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()), _action, 'auth', '{}'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.log_auth_activity(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_auth_activity(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.capture_document_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_version integer;
  v_kind text;
BEGIN
  IF TG_OP = 'UPDATE' AND
     ROW(OLD.name, OLD.path, OLD.mime, OLD.size, OLD.description, OLD.section, OLD.client_id, OLD.case_id)
       IS NOT DISTINCT FROM
     ROW(NEW.name, NEW.path, NEW.mime, NEW.size, NEW.description, NEW.section, NEW.client_id, NEW.case_id) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.id::text, 0));
  SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_version
    FROM public.document_versions
    WHERE document_id = NEW.id AND lawyer_id = NEW.lawyer_id;

  IF TG_OP = 'INSERT' THEN
    v_kind := COALESCE(NULLIF(current_setting('app.document_change_type', true), ''), 'initial');
    IF v_kind NOT IN ('initial', 'restore') THEN v_kind := 'initial'; END IF;
  ELSE
    v_kind := COALESCE(NULLIF(current_setting('app.document_change_type', true), ''), 'update');
    IF v_kind NOT IN ('update', 'restore') THEN v_kind := 'update'; END IF;
  END IF;

  INSERT INTO public.document_versions (
    document_id, lawyer_id, version_number, created_by, change_type,
    name, path, mime, size, description, section, client_id, case_id
  ) VALUES (
    NEW.id, NEW.lawyer_id, v_version, auth.uid(), v_kind,
    NEW.name, NEW.path, NEW.mime, NEW.size, NEW.description, NEW.section, NEW.client_id, NEW.case_id
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.capture_document_version() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS document_versions_after_insert ON public.documents;
CREATE TRIGGER document_versions_after_insert
  AFTER INSERT ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.capture_document_version();

DROP TRIGGER IF EXISTS document_versions_after_update ON public.documents;
CREATE TRIGGER document_versions_after_update
  AFTER UPDATE OF name, path, mime, size, description, section, client_id, case_id ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.capture_document_version();

CREATE OR REPLACE FUNCTION public.restore_document_version(_version_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v public.document_versions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v
    FROM public.document_versions
    WHERE id = _version_id AND lawyer_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Version not found or access denied';
  END IF;

  PERFORM set_config('app.document_change_type', 'restore', true);

  UPDATE public.documents
    SET name = v.name,
        path = v.path,
        mime = v.mime,
        size = v.size,
        description = v.description,
        section = v.section,
        client_id = v.client_id,
        case_id = v.case_id
    WHERE id = v.document_id AND lawyer_id = auth.uid();

  IF NOT FOUND THEN
    INSERT INTO public.documents (
      id, lawyer_id, name, path, mime, size, description, section, client_id, case_id
    ) VALUES (
      v.document_id, auth.uid(), v.name, v.path, v.mime, v.size,
      v.description, v.section, v.client_id, v.case_id
    );
  END IF;

  RETURN v.document_id;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_document_version(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_document_version(uuid) TO authenticated;

-- Versioned objects cannot be deleted from Storage while referenced by the immutable history.
DROP POLICY IF EXISTS "lawyer files delete" ON storage.objects;
CREATE POLICY "lawyer files delete unversioned"
  ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'client-files'
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND NOT EXISTS (
      SELECT 1 FROM public.document_versions dv
      WHERE dv.lawyer_id = auth.uid() AND dv.path = objects.name
    )
  );

-- Seed a baseline version for documents that existed before this migration.
INSERT INTO public.document_versions (
  document_id, lawyer_id, version_number, created_by, change_type,
  name, path, mime, size, description, section, client_id, case_id
)
SELECT d.id, d.lawyer_id, 1, NULL, 'initial',
       d.name, d.path, d.mime, d.size, d.description, d.section, d.client_id, d.case_id
FROM public.documents AS d
WHERE NOT EXISTS (
  SELECT 1 FROM public.document_versions AS dv WHERE dv.document_id = d.id
)
ON CONFLICT (document_id, version_number) DO NOTHING;
