-- STAGED MIGRATION: requires existing rwx_management_route and its CAS migration.
-- Apply only with all workers frozen and old DB clients excluded.
BEGIN;
LOCK TABLE public.nodes IN SHARE ROW EXCLUSIVE MODE;
CREATE SEQUENCE public.rwx_management_lifecycle_revision_seq AS bigint START 1 NO CYCLE;
CREATE TABLE public.rwx_management_lifecycle_revision(
 node_uuid uuid PRIMARY KEY REFERENCES public.nodes(uuid) ON DELETE CASCADE,
 revision bigint NOT NULL UNIQUE CHECK(revision>0)
);
INSERT INTO public.rwx_management_lifecycle_revision(node_uuid,revision)
 SELECT uuid,nextval('public.rwx_management_lifecycle_revision_seq') FROM public.nodes;
-- All observed pins remain bound to their original UUID even after detach.
CREATE TABLE public.rwx_management_identity_history(
 identity_pin text PRIMARY KEY CHECK(identity_pin ~ '^[0-9a-f]{64}$'),
 node_uuid uuid NOT NULL
);
INSERT INTO public.rwx_management_identity_history SELECT identity_pin,node_uuid FROM public.rwx_management_route;
REVOKE ALL ON public.rwx_management_lifecycle_revision, public.rwx_management_identity_history, public.rwx_management_lifecycle_revision_seq FROM PUBLIC;
-- Avoid generation ABA against existing configured routes.
SELECT setval('public.rwx_management_lifecycle_revision_seq',GREATEST(
 (SELECT last_value FROM public.rwx_management_lifecycle_revision_seq),
 COALESCE((SELECT max(generation) FROM public.rwx_management_route),0),1));
CREATE FUNCTION public.rwx_management_lifecycle_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   INSERT INTO public.rwx_management_lifecycle_revision VALUES (NEW.uuid,nextval('public.rwx_management_lifecycle_revision_seq'));
 ELSIF OLD.address IS DISTINCT FROM NEW.address OR OLD.port IS DISTINCT FROM NEW.port OR
 OLD.proxy_url IS DISTINCT FROM NEW.proxy_url OR OLD.is_disabled IS DISTINCT FROM NEW.is_disabled THEN
   UPDATE public.rwx_management_lifecycle_revision SET revision=nextval('public.rwx_management_lifecycle_revision_seq')
     WHERE node_uuid=NEW.uuid;
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing lifecycle revision'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rwx_management_lifecycle_change AFTER INSERT OR UPDATE OF address,port,proxy_url,is_disabled
 ON public.nodes FOR EACH ROW EXECUTE FUNCTION public.rwx_management_lifecycle_changed();
-- Remove legacy ungated initial-enrollment routine; old callers must fail.
DROP FUNCTION public.rwx_management_route_enroll(uuid,text,text,text);
CREATE FUNCTION public.rwx_management_lifecycle_commit(
 wanted uuid, wanted_address text, expected_revision bigint, expected_generation bigint,
 operation text,wanted_pin text,wanted_digest text,expires_ms bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; r public.rwx_management_route%ROWTYPE; rev bigint; new_rev bigint; owner_uuid uuid;
BEGIN
 IF expected_revision IS NULL OR expected_revision<1 OR wanted_address IS NULL OR
 wanted_pin IS NULL OR wanted_pin !~ '^[0-9a-f]{64}$' OR wanted_digest IS NULL OR wanted_digest !~ '^[0-9a-f]{64}$'
 OR expires_ms IS NULL OR operation IS NULL OR operation NOT IN ('enroll','detach') THEN RETURN false; END IF;
 SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;
 IF NOT FOUND OR n.address IS DISTINCT FROM wanted_address OR n.port IS DISTINCT FROM 2222 OR
 n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS NOT NULL THEN RETURN false; END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR rev IS DISTINCT FROM expected_revision OR
 expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN false; END IF;
 SELECT * INTO r FROM public.rwx_management_route WHERE node_uuid=wanted FOR UPDATE;
 IF operation='enroll' THEN
   IF FOUND OR expected_generation IS NOT NULL THEN RETURN false; END IF;
   -- Serializes same certificate attempts across different node rows.
   INSERT INTO public.rwx_management_identity_history VALUES(wanted_pin,wanted) ON CONFLICT DO NOTHING;
   SELECT node_uuid INTO owner_uuid FROM public.rwx_management_identity_history WHERE identity_pin=wanted_pin FOR UPDATE;
   IF owner_uuid IS DISTINCT FROM wanted THEN RETURN false; END IF;
   IF expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'Expired lifecycle proof'; END IF;
   new_rev:=nextval('public.rwx_management_lifecycle_revision_seq');
   INSERT INTO public.rwx_management_route(node_uuid,identity_pin,broker_digest,generation,valid)
     VALUES(wanted,wanted_pin,wanted_digest,new_rev,true);
 ELSE
   IF NOT FOUND OR r.generation IS DISTINCT FROM expected_generation OR r.valid IS DISTINCT FROM true OR
      r.identity_pin IS DISTINCT FROM wanted_pin OR r.broker_digest IS DISTINCT FROM wanted_digest THEN RETURN false; END IF;
   DELETE FROM public.rwx_management_route WHERE node_uuid=wanted;
   new_rev:=nextval('public.rwx_management_lifecycle_revision_seq');
 END IF;
 UPDATE public.rwx_management_lifecycle_revision SET revision=new_rev WHERE node_uuid=wanted;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rwx_management_lifecycle_commit(uuid,text,bigint,bigint,text,text,text,bigint) FROM PUBLIC;
COMMIT;
