-- Private initial data-path lock. No public grants. Hold only the exact
-- node and lifecycle rows while executing a bounded private management
-- request. Do NOT lock the global profile generation or reservation row for
-- the network duration: ordinary subscription/user writes can continue and
-- the final generation/reservation CAS rejects stale/ineligible work.
CREATE FUNCTION public.rwx_plain_initial_locked(
 p_node uuid,p_operation text,p_kind text,p_address text,p_scope text,p_pin text,p_expected_revision bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; rev bigint;
BEGIN
 IF p_operation IS NULL OR p_operation !~ '^[0-9a-f]{32}$'
 OR p_kind IS NULL OR p_kind NOT IN ('legacy','new')
 OR p_address IS NULL OR p_scope IS NULL OR p_scope !~ '^[0-9a-f]{64}$'
 OR p_pin IS NULL OR p_pin !~ '^[0-9a-f]{64}$'
 OR p_expected_revision IS NULL OR p_expected_revision<1 THEN RETURN false;END IF;
 SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR SHARE;
 IF NOT FOUND OR n.address IS DISTINCT FROM p_address OR n.port IS DISTINCT FROM 2222
 OR n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS NOT NULL THEN RETURN false;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR SHARE;
 IF NOT FOUND OR rev IS DISTINCT FROM p_expected_revision THEN RETURN false;END IF;
 IF EXISTS(SELECT FROM public.rwx_management_route WHERE node_uuid=p_node)
 OR EXISTS(SELECT FROM public.rwx_plain_recovery_ledger WHERE node_uuid=p_node)
 OR NOT EXISTS(SELECT FROM public.rwx_plain_recovery_reservation WHERE node_uuid=p_node AND operation_id=p_operation AND scope_kind=p_kind AND scope_digest=p_scope AND expected_revision=rev AND state='pending') THEN RETURN false;END IF;
 IF p_kind='legacy' THEN
  RETURN NOT EXISTS(SELECT FROM public.rwx_management_isolated_node WHERE node_uuid=p_node)
   AND EXISTS(SELECT FROM public.rwx_management_legacy_rotation WHERE node_uuid=p_node AND operation_id=p_operation AND address=p_address AND scope_digest=p_scope AND server_pin=p_pin AND state='prepared' AND phase_revision=rev);
 END IF;
 RETURN NOT EXISTS(SELECT FROM public.rwx_management_legacy_rotation WHERE node_uuid=p_node)
  AND EXISTS(SELECT FROM public.rwx_management_isolated_node WHERE node_uuid=p_node AND address=p_address AND scope_digest=p_scope AND server_pin=p_pin);
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_initial_locked(uuid,text,text,text,text,text,bigint) FROM PUBLIC;
