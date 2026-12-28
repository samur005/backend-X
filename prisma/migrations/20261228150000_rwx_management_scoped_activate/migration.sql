-- Optional staged NEW scoped trust ONLY. This function never changes profile,
-- inbounds, data plane, is_disabled/enabled, user rows or subscription state.
-- Normal node creation/profile/enable remains independently authorized.
BEGIN;
CREATE FUNCTION public.rwx_management_activate_isolated_scope(
 wanted uuid,wanted_address text,expected_revision bigint,expected_scope_digest text,wanted_pin text,
 wanted_broker_digest text,wanted_marker text,wanted_mode text,expires_ms bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; s public.rwx_management_isolated_node%ROWTYPE; rev bigint;
BEGIN
 IF wanted IS NULL OR wanted_address IS NULL OR expected_revision IS NULL OR expected_revision<1
 OR expected_scope_digest IS NULL OR expected_scope_digest !~ '^[0-9a-f]{64}$'
 OR wanted_pin IS NULL OR wanted_pin !~ '^[0-9a-f]{64}$'
 OR wanted_broker_digest IS NULL OR wanted_broker_digest !~ '^[0-9a-f]{64}$'
 OR wanted_mode IS NULL OR wanted_mode NOT IN ('direct','reverse')
 OR expires_ms IS NULL OR expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000
 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000
 OR (wanted_mode='direct' AND wanted_marker IS NOT NULL)
 OR (wanted_mode='reverse' AND wanted_marker IS NULL) THEN RETURN false;END IF;
 -- Same lock order as existing lifecycle/CAS. Scope cannot change or be
 -- deleted (immutable trigger), but repeat exact public digest under lock.
 SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;
 IF NOT FOUND OR n.address IS DISTINCT FROM wanted_address OR n.port IS DISTINCT FROM 2222
 OR n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS NOT NULL THEN RETURN false;END IF;
 SELECT * INTO s FROM public.rwx_management_isolated_node WHERE node_uuid=wanted FOR SHARE;
 IF NOT FOUND OR s.address IS DISTINCT FROM wanted_address OR s.server_pin IS DISTINCT FROM wanted_pin
 OR s.scope_digest IS DISTINCT FROM expected_scope_digest THEN RETURN false;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR rev IS DISTINCT FROM expected_revision OR EXISTS(SELECT 1 FROM public.rwx_management_route WHERE node_uuid=wanted) THEN RETURN false;END IF;
 -- Existing functions re-check revision, pin history, marker and expiry.
 -- Nested calls use SAME transaction and row locks: no unpinned intermediate.
 IF wanted_mode='direct' THEN
  RETURN public.rwx_management_lifecycle_commit(wanted,wanted_address,expected_revision,NULL,'enroll',wanted_pin,wanted_broker_digest,expires_ms);
 ELSE
  RETURN public.rwx_management_lifecycle_bootstrap(wanted,wanted_address,expected_revision,wanted_pin,wanted_broker_digest,wanted_marker,expires_ms);
 END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_activate_isolated_scope(uuid,text,bigint,text,text,text,text,text,bigint) FROM PUBLIC;
COMMIT;
