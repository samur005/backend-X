-- Staged v2 isolated management route binding. No runtime grants or scheduler.
ALTER TABLE public.rwx_mixed_recovery_ledger
 ADD COLUMN broker_digest text CHECK(broker_digest ~ '^[0-9a-f]{64}$'),
 ADD COLUMN route_generation bigint CHECK(route_generation>=0),
 ADD COLUMN claim_route_generation bigint CHECK(claim_route_generation>=0),
 ADD COLUMN claim_revision bigint CHECK(claim_revision>0),
 ADD COLUMN claim_mode text CHECK(claim_mode IN ('initial','direct','reverse')),
 ADD CHECK((broker_digest IS NULL)=(route_generation IS NULL));
-- Root-issued immutable enrollment in the existing isolated metadata table,
-- distinct versioned digest; do not convert a pre-existing V1 identity.
CREATE OR REPLACE FUNCTION public.rwx_mixed_recovery_reserve(p_node uuid,p_operation text,p_scope text,p_server text,p_ca text,p_client text,p_jwt text,p_revision bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; rev bigint; expected text; registered public.rwx_management_isolated_node%ROWTYPE;
BEGIN
 IF p_operation IS NULL OR p_operation !~ '^[0-9a-f]{32}$' OR p_scope IS NULL OR p_scope !~ '^[0-9a-f]{64}$' OR p_revision IS NULL OR p_revision<1
 OR p_server IS NULL OR p_ca IS NULL OR p_client IS NULL OR p_jwt IS NULL OR p_server !~ '^[0-9a-f]{64}$' OR p_ca !~ '^[0-9a-f]{64}$' OR p_client !~ '^[0-9a-f]{64}$' OR p_jwt !~ '^[0-9a-f]{64}$'
 OR cardinality(ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[p_server,p_ca,p_client,p_jwt]) AS x))<>4 THEN RETURN false;END IF;
 PERFORM public.rwx_plain_profile_generation_snapshot();
 SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR UPDATE;
 IF NOT FOUND OR n.address !~ '^[a-z0-9.]{1,253}$' OR n.port IS DISTINCT FROM 2222 OR n.proxy_url IS NOT NULL OR n.is_disabled IS DISTINCT FROM false OR NOT public.rwx_plain_profile_eligible(p_node)
 OR EXISTS(SELECT FROM public.rwx_management_route WHERE node_uuid=p_node) OR EXISTS(SELECT FROM public.rwx_plain_recovery_reservation WHERE node_uuid=p_node OR operation_id=p_operation) OR EXISTS(SELECT FROM public.rwx_plain_recovery_ledger WHERE node_uuid=p_node OR operation_id=p_operation) THEN RETURN false;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR rev<>p_revision THEN RETURN false;END IF;
 expected:=encode(sha256(convert_to('["rwx-isolated-node-mixed-v2",'||to_json(p_node::text)::text||','||to_json(n.address)::text||',2222,'||to_json(p_server)::text||','||to_json(p_ca)::text||','||to_json(p_client)::text||','||to_json(p_jwt)::text||']','UTF8')),'hex');
 IF expected IS DISTINCT FROM p_scope OR EXISTS(SELECT FROM public.rwx_management_legacy_rotation WHERE node_uuid=p_node) OR EXISTS(SELECT FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node OR operation_id=p_operation) THEN RETURN false;END IF;
 SELECT * INTO registered FROM public.rwx_management_isolated_node WHERE node_uuid=p_node FOR SHARE;
 IF FOUND THEN
  IF registered.address IS DISTINCT FROM n.address OR registered.scope_digest IS DISTINCT FROM p_scope OR registered.server_pin IS DISTINCT FROM p_server OR registered.ca_pin IS DISTINCT FROM p_ca OR registered.client_pin IS DISTINCT FROM p_client OR registered.jwt_pin IS DISTINCT FROM p_jwt THEN RETURN false;END IF;
 ELSE
  INSERT INTO public.rwx_management_isolated_node VALUES(p_node,n.address,p_server,p_ca,p_client,p_jwt,p_scope);
 END IF;
 INSERT INTO public.rwx_mixed_recovery_ledger(node_uuid,operation_id,scope_digest,address,expected_revision,state) VALUES(p_node,p_operation,p_scope,n.address,rev,'reserved') ON CONFLICT DO NOTHING;RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_reserve(uuid,text,text,text,text,text,text,bigint) FROM PUBLIC;

-- Caller holds node and ledger locks. Same immutable identity, exact route
-- pin/broker and revision; no manual proxy. Initial state cannot adopt a route.
CREATE FUNCTION public.rwx_mixed_route_snapshot(p_node uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE;i public.rwx_management_isolated_node%ROWTYPE;s public.rwx_mixed_recovery_ledger%ROWTYPE;r public.rwx_management_route%ROWTYPE;rev bigint;
BEGIN
 SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR SHARE;SELECT * INTO i FROM public.rwx_management_isolated_node WHERE node_uuid=p_node FOR SHARE;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR SHARE;SELECT * INTO s FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node FOR SHARE;
 IF NOT FOUND OR n.address IS DISTINCT FROM s.address OR n.port IS DISTINCT FROM 2222 OR n.is_disabled IS DISTINCT FROM false OR i.address IS DISTINCT FROM s.address OR i.scope_digest IS DISTINCT FROM s.scope_digest OR rev IS NULL OR rev<s.expected_revision THEN RETURN NULL;END IF;
 SELECT * INTO r FROM public.rwx_management_route WHERE node_uuid=p_node FOR SHARE;
 IF s.route_generation IS NULL THEN
  IF FOUND OR n.proxy_url IS NOT NULL OR rev<>s.expected_revision THEN RETURN NULL;END IF;
  RETURN jsonb_build_object('address',s.address,'serverPin',i.server_pin,'revision',rev::text,'routeGeneration',NULL,'brokerDigest',NULL,'mode','initial');
 END IF;
 IF NOT FOUND OR r.generation<s.route_generation OR r.valid IS DISTINCT FROM true OR r.identity_pin IS DISTINCT FROM i.server_pin OR r.broker_digest IS DISTINCT FROM s.broker_digest OR (n.proxy_url IS NOT NULL AND encode(sha256(convert_to(n.proxy_url,'UTF8')),'hex') IS DISTINCT FROM r.broker_digest) THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('address',s.address,'serverPin',i.server_pin,'revision',rev::text,'routeGeneration',r.generation::text,'brokerDigest',r.broker_digest,'mode',CASE WHEN n.proxy_url IS NULL THEN 'direct' ELSE 'reverse' END);
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_route_snapshot(uuid) FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.rwx_mixed_recovery_claim(p_node uuid,p_operation text,p_scope text,p_claim text,p_asset text,p_previous text,p_expires_ms bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_mixed_recovery_ledger%ROWTYPE;n public.nodes%ROWTYPE;rev bigint;g bigint;route jsonb;
BEGIN
 IF p_claim IS NULL OR p_claim !~ '^[0-9a-f]{32}$' OR p_asset IS NULL OR p_asset !~ '^[0-9a-f]{64}$' OR p_expires_ms IS NULL OR p_expires_ms<=EXTRACT(epoch FROM clock_timestamp())*1000 OR p_expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+120000 THEN RETURN NULL;END IF;
 g:=public.rwx_plain_profile_generation_snapshot();SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR SHARE;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR SHARE;
 SELECT * INTO s FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR s.operation_id IS DISTINCT FROM p_operation OR s.scope_digest IS DISTINCT FROM p_scope OR s.receipt_digest IS DISTINCT FROM p_previous THEN RETURN NULL;END IF;
 IF s.state='claimed' THEN IF s.claim_expires_ms<=EXTRACT(epoch FROM clock_timestamp())*1000 THEN UPDATE public.rwx_mixed_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;UPDATE public.rwx_mixed_claim_history SET status='quarantined' WHERE claim_id=s.claim_id;END IF;RETURN NULL;END IF;
 IF s.state NOT IN ('reserved','held') THEN RETURN NULL;END IF;
 route:=public.rwx_mixed_route_snapshot(p_node);
 IF route IS NULL OR NOT public.rwx_plain_profile_eligible(p_node) THEN UPDATE public.rwx_mixed_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;RETURN NULL;END IF;
 IF s.applied_generation IS NOT NULL AND g<s.applied_generation THEN RETURN NULL;END IF;
 IF s.applied_generation=g AND s.asset_generation=p_asset AND s.dirty_counter=s.acknowledged_counter THEN RETURN NULL;END IF;
 IF s.applied_generation=g THEN g:=nextval('public.rwx_plain_profile_generation_seq'::regclass);END IF;
 INSERT INTO public.rwx_mixed_claim_history VALUES(p_claim,p_node,g,'claimed') ON CONFLICT DO NOTHING;IF NOT FOUND THEN RETURN NULL;END IF;
 UPDATE public.rwx_mixed_recovery_ledger SET state='claimed',claim_id=p_claim,claim_generation=g,claim_asset=p_asset,claim_counter=s.dirty_counter,claim_challenge=NULL,claim_expires_ms=p_expires_ms,claim_route_generation=(route->>'routeGeneration')::bigint,claim_revision=(route->>'revision')::bigint,claim_mode=route->>'mode' WHERE node_uuid=p_node;
 RETURN jsonb_build_object('claimId',p_claim,'generation',g::text,'assetGeneration',p_asset,'previousReceiptDigest',s.receipt_digest,'route',route);
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_claim(uuid,text,text,text,text,text,bigint) FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.rwx_mixed_recovery_ack(p_node uuid,p_claim text,p_generation bigint,p_asset text,p_challenge text,p_receipt text,p_incarnation text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_mixed_recovery_ledger%ROWTYPE;n public.nodes%ROWTYPE;rev bigint;g bigint;route jsonb;
BEGIN
 IF p_receipt IS NULL OR p_receipt !~ '^[0-9a-f]{64}$' OR p_incarnation IS NULL OR p_incarnation !~ '^[0-9a-f]{64}$' OR p_challenge IS NULL OR p_challenge !~ '^[0-9a-f]{64}$' THEN RETURN false;END IF;
 g:=public.rwx_plain_profile_generation_snapshot();SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR SHARE;SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR SHARE;
 SELECT * INTO s FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND THEN RETURN false;END IF;
 route:=public.rwx_mixed_route_snapshot(p_node);
 IF s.state<>'claimed' OR s.claim_id IS DISTINCT FROM p_claim OR s.claim_generation IS DISTINCT FROM p_generation OR s.claim_asset IS DISTINCT FROM p_asset OR s.claim_challenge IS DISTINCT FROM p_challenge OR g IS DISTINCT FROM p_generation OR s.claim_expires_ms<=EXTRACT(epoch FROM clock_timestamp())*1000 OR (s.node_incarnation IS NOT NULL AND s.node_incarnation IS DISTINCT FROM p_incarnation) OR route IS NULL OR (route->>'revision')::bigint IS DISTINCT FROM s.claim_revision OR (route->>'routeGeneration')::bigint IS DISTINCT FROM s.claim_route_generation OR (route->>'mode') IS DISTINCT FROM s.claim_mode OR NOT public.rwx_plain_profile_eligible(p_node) THEN RETURN false;END IF;
 UPDATE public.rwx_mixed_claim_history SET status='acked' WHERE claim_id=p_claim AND status='claimed';IF NOT FOUND THEN RAISE EXCEPTION 'mixed claim history refused';END IF;
 UPDATE public.rwx_mixed_recovery_ledger SET state='held',applied_generation=p_generation,receipt_digest=p_receipt,asset_generation=p_asset,node_incarnation=p_incarnation,acknowledged_counter=s.claim_counter,expected_revision=s.claim_revision,route_generation=s.claim_route_generation,claim_route_generation=NULL,claim_revision=NULL,claim_mode=NULL,claim_id=NULL,claim_generation=NULL,claim_asset=NULL,claim_counter=NULL,claim_challenge=NULL,claim_expires_ms=NULL WHERE node_uuid=p_node;RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_ack(uuid,text,bigint,text,text,text,text) FROM PUBLIC;

-- Same row locks through network operation; no generation lock across network.
CREATE FUNCTION public.rwx_mixed_recovery_locked(p_node uuid,p_operation text,p_scope text,p_claim text,p_generation bigint,p_challenge text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_mixed_recovery_ledger%ROWTYPE;route jsonb;
BEGIN
 PERFORM 1 FROM public.nodes WHERE uuid=p_node FOR SHARE;
 SELECT * INTO s FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node FOR SHARE;
 IF NOT FOUND OR s.operation_id IS DISTINCT FROM p_operation OR s.scope_digest IS DISTINCT FROM p_scope OR s.state<>'claimed' OR s.claim_id IS DISTINCT FROM p_claim OR s.claim_generation IS DISTINCT FROM p_generation OR s.claim_challenge IS DISTINCT FROM p_challenge OR s.claim_expires_ms<=EXTRACT(epoch FROM clock_timestamp())*1000 THEN RETURN NULL;END IF;
 route:=public.rwx_mixed_route_snapshot(p_node);
 IF route IS NULL OR (route->>'revision')::bigint IS DISTINCT FROM s.claim_revision OR (route->>'routeGeneration')::bigint IS DISTINCT FROM s.claim_route_generation OR (route->>'mode') IS DISTINCT FROM s.claim_mode THEN RETURN NULL;END IF;
 RETURN route;
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_locked(uuid,text,text,text,bigint,text) FROM PUBLIC;
-- After a real current receipt, independently authenticated application
-- data proof and verified caller/fleet fencing. Do not call from public CRUD.
CREATE FUNCTION public.rwx_mixed_recovery_activate(p_node uuid,p_operation text,p_scope text,p_generation bigint,p_asset text,p_receipt text,p_pin text,p_broker text,p_marker text,p_mode text,p_expires_ms bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_mixed_recovery_ledger%ROWTYPE;r public.rwx_management_route%ROWTYPE;rv bigint;route jsonb;g bigint;
BEGIN
 IF p_pin IS NULL OR p_pin !~ '^[0-9a-f]{64}$' OR p_broker IS NULL OR p_broker !~ '^[0-9a-f]{64}$' OR p_mode NOT IN ('direct','reverse') OR p_expires_ms IS NULL OR p_expires_ms<=EXTRACT(epoch FROM clock_timestamp())*1000 OR p_expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN false;END IF;
 g:=public.rwx_plain_profile_generation_snapshot();PERFORM 1 FROM public.nodes WHERE uuid=p_node FOR UPDATE;
 SELECT * INTO s FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR s.state<>'held' OR s.operation_id IS DISTINCT FROM p_operation OR s.scope_digest IS DISTINCT FROM p_scope OR s.applied_generation IS DISTINCT FROM p_generation OR g IS DISTINCT FROM p_generation OR s.asset_generation IS DISTINCT FROM p_asset OR s.receipt_digest IS DISTINCT FROM p_receipt OR s.route_generation IS NOT NULL OR NOT public.rwx_plain_profile_eligible(p_node) THEN RETURN false;END IF;
 route:=public.rwx_mixed_route_snapshot(p_node);
 IF route IS NULL OR route->>'mode'<>'initial' OR route->>'serverPin' IS DISTINCT FROM p_pin THEN RETURN false;END IF;
 IF NOT public.rwx_management_activate_isolated_scope(p_node,s.address,s.expected_revision,p_scope,p_pin,p_broker,p_marker,p_mode,p_expires_ms) THEN RETURN false;END IF;
 SELECT * INTO STRICT r FROM public.rwx_management_route WHERE node_uuid=p_node;SELECT revision INTO STRICT rv FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node;
 IF r.valid IS DISTINCT FROM true OR r.identity_pin IS DISTINCT FROM p_pin OR r.broker_digest IS DISTINCT FROM p_broker OR rv<=s.expected_revision OR public.rwx_plain_profile_generation_snapshot() IS DISTINCT FROM p_generation THEN RAISE EXCEPTION 'mixed route activation CAS refused';END IF;
 UPDATE public.rwx_mixed_recovery_ledger SET expected_revision=rv,route_generation=r.generation,broker_digest=p_broker WHERE node_uuid=p_node;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_activate(uuid,text,text,bigint,text,text,text,text,text,text,bigint) FROM PUBLIC;
