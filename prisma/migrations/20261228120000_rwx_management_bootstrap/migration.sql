-- Optional staged migration. Requires base managed-route and lifecycle migrations.
-- No public controller, no host grants. All commissioning workers verified first.
BEGIN;
CREATE FUNCTION public.rwx_management_lifecycle_bootstrap(
 wanted uuid,wanted_address text,expected_revision bigint,wanted_pin text,
 wanted_digest text,wanted_marker text,expires_ms bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; r public.rwx_management_route%ROWTYPE;
 rev bigint; initial_generation bigint; actual_generation bigint; actual_revision bigint;
 owner_uuid uuid; mat text[]; broker_address inet; broker_port integer;
BEGIN
 IF wanted IS NULL OR wanted_address IS NULL OR expected_revision IS NULL OR expected_revision<1
 OR wanted_pin IS NULL OR wanted_pin !~ '^[0-9a-f]{64}$'
 OR wanted_digest IS NULL OR wanted_digest !~ '^[0-9a-f]{64}$'
 OR wanted_marker IS NULL OR length(wanted_marker)>128 OR expires_ms IS NULL THEN RETURN false; END IF;
 -- Canonical credential-FREE marker only, exact UUID and RFC1918 broker port.
 mat:=regexp_match(wanted_marker,'^socks5h://([0-9a-f]{32})@([0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}):([0-9]{5})$');
 IF mat IS NULL OR mat[1] IS DISTINCT FROM replace(wanted::text,'-','') THEN RETURN false; END IF;
 BEGIN
   broker_address:=mat[2]::inet;broker_port:=mat[3]::integer;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
 END;
 IF family(broker_address)<>4 OR host(broker_address) IS DISTINCT FROM mat[2] OR
 NOT (broker_address <<= '10.0.0.0/8'::inet OR broker_address <<= '172.16.0.0/12'::inet OR broker_address <<= '192.168.0.0/16'::inet) OR
 broker_port<35000 OR broker_port>=40000 OR
 wanted_marker IS DISTINCT FROM 'socks5h://'||mat[1]||'@'||host(broker_address)||':'||broker_port::text OR
 encode(sha256(convert_to(wanted_marker,'UTF8')),'hex') IS DISTINCT FROM wanted_digest THEN RETURN false; END IF;
 SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;
 IF NOT FOUND OR n.address IS DISTINCT FROM wanted_address OR n.port IS DISTINCT FROM 2222 OR
 n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS NOT NULL THEN RETURN false; END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR rev IS DISTINCT FROM expected_revision OR
 expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN false; END IF;
 SELECT * INTO r FROM public.rwx_management_route WHERE node_uuid=wanted FOR UPDATE;
 IF FOUND THEN RETURN false; END IF;
 -- Preserve historical unique identity ownership across detach and re-enroll.
 INSERT INTO public.rwx_management_identity_history VALUES(wanted_pin,wanted) ON CONFLICT DO NOTHING;
 SELECT node_uuid INTO owner_uuid FROM public.rwx_management_identity_history WHERE identity_pin=wanted_pin FOR UPDATE;
 IF owner_uuid IS DISTINCT FROM wanted THEN RETURN false; END IF;
 IF expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'Expired offline bootstrap proof'; END IF;
 initial_generation:=nextval('public.rwx_management_lifecycle_revision_seq');
 INSERT INTO public.rwx_management_route(node_uuid,identity_pin,broker_digest,generation,valid)
 VALUES(wanted,wanted_pin,wanted_digest,initial_generation,true);
 -- Existing node UPDATE triggers advance both revisions. Under this same
 -- transaction/row lock, there is no externally visible unpinned reverse route.
 UPDATE public.nodes SET proxy_url=wanted_marker WHERE uuid=wanted;
 SELECT generation INTO actual_generation FROM public.rwx_management_route WHERE node_uuid=wanted AND valid;
 SELECT revision INTO actual_revision FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted;
 IF actual_generation IS DISTINCT FROM initial_generation+1 OR actual_revision IS NULL OR actual_revision<=initial_generation THEN
   RAISE EXCEPTION 'Offline bootstrap generation failed';
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rwx_management_lifecycle_bootstrap(uuid,text,bigint,text,text,text,bigint) FROM PUBLIC;
COMMIT;
