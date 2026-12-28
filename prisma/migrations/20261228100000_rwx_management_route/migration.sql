-- Experimental backend-side CAS primitive. DO NOT apply to production until
-- schema migration, identity enrolment, authenticated driver and worker cache
-- invalidation have been implemented/reviewed. No plaintext broker URL stored
-- in the metadata table. Host-side processes may not modify this table.
CREATE TABLE public.rwx_management_route (
    node_uuid uuid PRIMARY KEY REFERENCES public.nodes(uuid) ON DELETE CASCADE,
    identity_pin text NOT NULL UNIQUE CHECK(identity_pin ~ '^[0-9a-f]{64}$'),
    broker_digest text NOT NULL CHECK(broker_digest ~ '^[0-9a-f]{64}$'),
    generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0),
    valid boolean NOT NULL DEFAULT true
);
REVOKE ALL ON public.rwx_management_route FROM PUBLIC;

CREATE FUNCTION public.rwx_management_route_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF OLD.address IS DISTINCT FROM NEW.address OR OLD.port IS DISTINCT FROM NEW.port
       OR OLD.proxy_url IS DISTINCT FROM NEW.proxy_url OR OLD.is_disabled IS DISTINCT FROM NEW.is_disabled THEN
        UPDATE public.rwx_management_route
          SET generation=generation+1,
              valid=valid AND OLD.address IS NOT DISTINCT FROM NEW.address
                          AND OLD.port IS NOT DISTINCT FROM NEW.port
                          AND OLD.is_disabled IS NOT DISTINCT FROM NEW.is_disabled
          WHERE node_uuid=OLD.uuid;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER rwx_management_route_change
AFTER UPDATE OF address,port,proxy_url,is_disabled ON public.nodes
FOR EACH ROW EXECUTE FUNCTION public.rwx_management_route_changed();

-- Called only by trusted backend after verifying enrolled node identity and
-- exact dedicated broker configuration. Initial state cannot have a manual
-- proxy; existing bindings are never overwritten.
CREATE FUNCTION public.rwx_management_route_enroll(
    wanted uuid,wanted_address text,wanted_pin text,wanted_broker_digest text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE;
BEGIN
    IF wanted_pin IS NULL OR wanted_pin !~ '^[0-9a-f]{64}$' OR wanted_broker_digest IS NULL
      OR wanted_broker_digest !~ '^[0-9a-f]{64}$' OR wanted_address IS NULL THEN
        RETURN false;
    END IF;
    SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;
    IF NOT FOUND OR n.address IS DISTINCT FROM wanted_address OR n.port IS DISTINCT FROM 2222
       OR n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS NOT NULL THEN
        RETURN false;
    END IF;
    INSERT INTO public.rwx_management_route(node_uuid,identity_pin,broker_digest)
      VALUES(wanted,wanted_pin,wanted_broker_digest) ON CONFLICT DO NOTHING;
    RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.rwx_management_route_enroll(uuid,text,text,text) FROM PUBLIC;

-- Row lock ordering: nodes first then route; same as node UPDATE trigger.
-- Returns new generation only on verified success; NULL guarantees no write.
-- A DB/transport failure is NOT a null result: caller must recover journal.
CREATE FUNCTION public.rwx_management_route_cas(
    wanted uuid,wanted_address text,wanted_pin text,expected_generation bigint,
    expected_proxy text,next_proxy text
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; r public.rwx_management_route%ROWTYPE; new_generation bigint;
BEGIN
    IF wanted_pin IS NULL OR wanted_pin !~ '^[0-9a-f]{64}$'
        OR expected_generation IS NULL OR expected_generation<0 OR wanted_address IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;
    IF NOT FOUND OR n.address IS DISTINCT FROM wanted_address OR n.port IS DISTINCT FROM 2222
        OR n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS DISTINCT FROM expected_proxy THEN RETURN NULL; END IF;
    SELECT * INTO r FROM public.rwx_management_route WHERE node_uuid=wanted FOR UPDATE;
    IF NOT FOUND OR r.valid IS DISTINCT FROM true OR r.generation IS DISTINCT FROM expected_generation
       OR r.identity_pin IS DISTINCT FROM wanted_pin THEN RETURN NULL; END IF;
    -- The managed route can only switch between direct (null) and the exact
    -- digest of the enrolled broker URL. A manual URL must never be replaced.
    IF expected_proxy IS NOT NULL AND encode(sha256(convert_to(expected_proxy,'UTF8')),'hex') IS DISTINCT FROM r.broker_digest THEN RETURN NULL; END IF;
    IF next_proxy IS NOT NULL AND encode(sha256(convert_to(next_proxy,'UTF8')),'hex') IS DISTINCT FROM r.broker_digest THEN RETURN NULL; END IF;
    IF next_proxy IS NOT DISTINCT FROM expected_proxy THEN RETURN r.generation; END IF;
    UPDATE public.nodes SET proxy_url=next_proxy WHERE uuid=wanted;
    SELECT generation INTO new_generation FROM public.rwx_management_route WHERE node_uuid=wanted;
    IF new_generation IS DISTINCT FROM r.generation+1 THEN RAISE EXCEPTION 'Managed route generation failed'; END IF;
    RETURN new_generation;
END $$;
REVOKE ALL ON FUNCTION public.rwx_management_route_cas(uuid,text,text,bigint,text,text) FROM PUBLIC;
