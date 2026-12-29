-- Stage only: force all route CAS callers to provide original health-proof
-- expiration. The actual writer fence and management IPC remain closed.
-- Dropping the legacy overload excludes unbounded callers; upgrade backend
-- and schema together before any separately qualified route commissioning.
BEGIN;
DROP FUNCTION public.rwx_management_route_cas(uuid,text,text,bigint,text,text);
CREATE FUNCTION public.rwx_management_route_cas(
    wanted uuid,wanted_address text,wanted_pin text,expected_generation bigint,
    expected_proxy text,next_proxy text,expires_ms bigint
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; r public.rwx_management_route%ROWTYPE; new_generation bigint;
BEGIN
    IF wanted_pin IS NULL OR wanted_pin !~ '^[0-9a-f]{64}$'
        OR expected_generation IS NULL OR expected_generation<0 OR wanted_address IS NULL
        OR expires_ms IS NULL OR expires_ms <= EXTRACT(epoch FROM clock_timestamp())*1000
        OR expires_ms > EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN NULL; END IF;
    SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;
    IF NOT FOUND OR n.address IS DISTINCT FROM wanted_address OR n.port IS DISTINCT FROM 2222
        OR n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS DISTINCT FROM expected_proxy THEN RETURN NULL; END IF;
    SELECT * INTO r FROM public.rwx_management_route WHERE node_uuid=wanted FOR UPDATE;
    IF NOT FOUND OR r.valid IS DISTINCT FROM true OR r.generation IS DISTINCT FROM expected_generation
       OR r.identity_pin IS DISTINCT FROM wanted_pin THEN RETURN NULL; END IF;
    -- The caller's health proof can expire behind either row lock. Do not
    -- update any route, even with unchanged identity and generation, after
    -- the original proof deadline. clock_timestamp() is wall time, unlike
    -- transaction_timestamp() (which would be stale during a lock wait).
    IF expires_ms <= EXTRACT(epoch FROM clock_timestamp())*1000 THEN RETURN NULL; END IF;
    -- The managed route can only switch between direct (null) and the exact
    -- digest of the enrolled broker URL. A manual URL must never be replaced.
    IF expected_proxy IS NOT NULL AND encode(sha256(convert_to(expected_proxy,'UTF8')),'hex') IS DISTINCT FROM r.broker_digest THEN RETURN NULL; END IF;
    IF next_proxy IS NOT NULL AND encode(sha256(convert_to(next_proxy,'UTF8')),'hex') IS DISTINCT FROM r.broker_digest THEN RETURN NULL; END IF;
    IF next_proxy IS NOT DISTINCT FROM expected_proxy THEN RETURN r.generation; END IF;
    IF expires_ms <= EXTRACT(epoch FROM clock_timestamp())*1000 THEN RETURN NULL; END IF;
    UPDATE public.nodes SET proxy_url=next_proxy WHERE uuid=wanted;
    SELECT generation INTO new_generation FROM public.rwx_management_route WHERE node_uuid=wanted;
    IF new_generation IS DISTINCT FROM r.generation+1 THEN RAISE EXCEPTION 'Managed route generation failed'; END IF;
    RETURN new_generation;
END $$;
REVOKE ALL ON FUNCTION public.rwx_management_route_cas(uuid,text,text,bigint,text,text,bigint) FROM PUBLIC;
COMMIT;
