-- Staged only. No public grants or scheduler activation. Exact plain scope
-- receipt commit records data-free durable desired-state reconciliation.
CREATE TABLE public.rwx_plain_recovery_ledger(
 node_uuid uuid PRIMARY KEY REFERENCES public.nodes(uuid) ON DELETE RESTRICT,
 operation_id text NOT NULL UNIQUE CHECK(operation_id ~ '^[0-9a-f]{32}$'),
 scope_kind text NOT NULL CHECK(scope_kind IN ('legacy','new')),
 address text NOT NULL,
 scope_digest text NOT NULL CHECK(scope_digest ~ '^[0-9a-f]{64}$'),
 server_pin text NOT NULL CHECK(server_pin ~ '^[0-9a-f]{64}$'),
 broker_digest text NOT NULL CHECK(broker_digest ~ '^[0-9a-f]{64}$'),
 route_generation bigint NOT NULL CHECK(route_generation>=0),
 lifecycle_revision bigint NOT NULL CHECK(lifecycle_revision>0),
 applied_generation bigint NOT NULL CHECK(applied_generation>0),
 receipt_digest text NOT NULL CHECK(receipt_digest ~ '^[0-9a-f]{64}$'),
 node_incarnation text NOT NULL CHECK(node_incarnation ~ '^[0-9a-f]{64}$'),
 state text NOT NULL CHECK(state IN ('held','claimed','quarantined')),
 dirty_counter bigint NOT NULL DEFAULT 0 CHECK(dirty_counter>=0),
 acknowledged_counter bigint NOT NULL DEFAULT 0 CHECK(acknowledged_counter>=0 AND acknowledged_counter<=dirty_counter),
 claim_id text CHECK(claim_id ~ '^[0-9a-f]{32}$'),
 claim_generation bigint CHECK(claim_generation>0),
 claim_counter bigint CHECK(claim_counter>=0),
 claim_route_generation bigint CHECK(claim_route_generation>=0),
 claim_lifecycle_revision bigint CHECK(claim_lifecycle_revision>0),
 claim_expires_ms bigint,
 CHECK((claim_id IS NULL)=(claim_generation IS NULL) AND (claim_id IS NULL)=(claim_counter IS NULL) AND (claim_id IS NULL)=(claim_route_generation IS NULL) AND (claim_id IS NULL)=(claim_lifecycle_revision IS NULL) AND (claim_id IS NULL)=(claim_expires_ms IS NULL)),
 CHECK((state='held' AND claim_id IS NULL) OR (state='claimed' AND claim_id IS NOT NULL) OR state='quarantined')
);
REVOKE ALL ON public.rwx_plain_recovery_ledger FROM PUBLIC;
CREATE TABLE public.rwx_plain_recovery_claim_history(
 claim_id text PRIMARY KEY CHECK(claim_id ~ '^[0-9a-f]{32}$'),node_uuid uuid NOT NULL REFERENCES public.rwx_plain_recovery_ledger(node_uuid) ON DELETE RESTRICT,
 generation bigint NOT NULL CHECK(generation>0), status text NOT NULL CHECK(status IN ('claimed','acked','quarantined'))
);
REVOKE ALL ON public.rwx_plain_recovery_claim_history FROM PUBLIC;
-- Durable reservation BEFORE isolated credentials become reachable. This
-- closes the interval where new scoped node has no route metadata yet.
CREATE TABLE public.rwx_plain_recovery_reservation(
 node_uuid uuid PRIMARY KEY REFERENCES public.nodes(uuid) ON DELETE RESTRICT,
 operation_id text NOT NULL UNIQUE CHECK(operation_id ~ '^[0-9a-f]{32}$'),
 scope_kind text NOT NULL CHECK(scope_kind IN ('legacy','new')),
 scope_digest text NOT NULL CHECK(scope_digest ~ '^[0-9a-f]{64}$'),
 expected_revision bigint NOT NULL CHECK(expected_revision>0),
 state text NOT NULL CHECK(state IN ('pending','blocked','committed')),
 dirty_counter bigint NOT NULL DEFAULT 0 CHECK(dirty_counter>=0)
);
REVOKE ALL ON public.rwx_plain_recovery_reservation FROM PUBLIC;
CREATE FUNCTION public.rwx_plain_recovery_reserve(p_node uuid,p_operation text,p_kind text,p_scope text,p_expected_revision bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; rev bigint;
BEGIN
 IF p_operation IS NULL OR p_operation !~ '^[0-9a-f]{32}$' OR p_scope IS NULL OR p_scope !~ '^[0-9a-f]{64}$' OR p_expected_revision IS NULL OR p_expected_revision<1 THEN RETURN false;END IF;
 PERFORM public.rwx_plain_profile_generation_snapshot();
 SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR UPDATE;
 IF NOT FOUND OR n.proxy_url IS NOT NULL OR n.port IS DISTINCT FROM 2222 OR n.is_disabled IS DISTINCT FROM false OR NOT public.rwx_plain_profile_eligible(p_node)
 OR EXISTS(SELECT FROM public.rwx_management_route WHERE node_uuid=p_node) OR EXISTS(SELECT FROM public.rwx_plain_recovery_ledger WHERE node_uuid=p_node) THEN RETURN false;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR rev<>p_expected_revision THEN RETURN false;END IF;
 IF p_kind='legacy' THEN
   IF NOT EXISTS(SELECT FROM public.rwx_management_legacy_rotation WHERE node_uuid=p_node AND operation_id=p_operation AND scope_digest=p_scope AND state='prepared' AND phase_revision=rev) THEN RETURN false;END IF;
 ELSIF p_kind='new' THEN
   IF NOT EXISTS(SELECT FROM public.rwx_management_isolated_node WHERE node_uuid=p_node AND scope_digest=p_scope) THEN RETURN false;END IF;
 ELSE RETURN false;END IF;
 INSERT INTO public.rwx_plain_recovery_reservation(node_uuid,operation_id,scope_kind,scope_digest,expected_revision,state) VALUES(p_node,p_operation,p_kind,p_scope,rev,'pending') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_recovery_reserve(uuid,text,text,text,bigint) FROM PUBLIC;
-- Must be invoked only by private scoped coordinator after actual authenticated
-- target receipt/recheck + independent data proof and verified fleet admission.
-- SQL validates generation and exact existing route CAS atomically; it cannot
-- validate cryptographic proof supplied by an untrusted caller. No PUBLIC grant.
CREATE FUNCTION public.rwx_plain_recovery_commit_initial(
 p_node uuid,p_operation text,p_kind text,p_address text,p_scope text,p_pin text,p_broker text,p_marker text,p_mode text,
 p_expected_revision bigint,p_generation bigint,p_receipt text,p_incarnation text,p_expires_ms bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g bigint;rev bigint;r public.rwx_management_route%ROWTYPE;pending public.rwx_plain_recovery_reservation%ROWTYPE;ok boolean;
BEGIN
 IF p_operation IS NULL OR p_operation !~ '^[0-9a-f]{32}$' OR p_kind IS NULL OR p_kind NOT IN ('legacy','new')
 OR p_scope IS NULL OR p_scope !~ '^[0-9a-f]{64}$' OR p_pin IS NULL OR p_pin !~ '^[0-9a-f]{64}$' OR p_broker IS NULL OR p_broker !~ '^[0-9a-f]{64}$'
 OR p_receipt IS NULL OR p_receipt !~ '^[0-9a-f]{64}$' OR p_incarnation IS NULL OR p_incarnation !~ '^[0-9a-f]{64}$'
 OR p_mode IS NULL OR p_mode NOT IN ('direct','reverse') OR (p_mode='direct' AND p_marker IS NOT NULL) OR (p_mode='reverse' AND p_marker IS NULL)
 OR p_expected_revision IS NULL OR p_expected_revision<1 OR p_generation IS NULL OR p_generation<1 THEN RETURN NULL;END IF;
 g:=public.rwx_plain_profile_generation_snapshot();
 IF g<>p_generation OR NOT public.rwx_plain_profile_eligible(p_node) OR EXISTS(SELECT FROM public.rwx_plain_recovery_ledger WHERE node_uuid=p_node OR operation_id=p_operation) THEN RETURN NULL;END IF;
 -- Node row lock first: ordinary managed route holds the same node row
 -- while calling admission, so it cannot pass a stale absence check.
 PERFORM 1 FROM public.nodes WHERE uuid=p_node FOR UPDATE;
 SELECT * INTO pending FROM public.rwx_plain_recovery_reservation WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR pending.state<>'pending' OR pending.operation_id IS DISTINCT FROM p_operation OR pending.scope_kind IS DISTINCT FROM p_kind OR pending.scope_digest IS DISTINCT FROM p_scope OR pending.expected_revision IS DISTINCT FROM p_expected_revision THEN RETURN NULL;END IF;
 IF p_kind='legacy' THEN
   IF NOT EXISTS(SELECT FROM public.rwx_management_legacy_rotation WHERE node_uuid=p_node AND operation_id=p_operation AND address=p_address AND scope_digest=p_scope AND server_pin=p_pin AND state='prepared') THEN RETURN NULL;END IF;
   rev:=public.rwx_management_legacy_commit(p_node,p_operation,p_expected_revision,p_scope,p_broker,p_marker,p_mode,p_expires_ms);
   IF rev IS NULL THEN RETURN NULL;END IF;
 ELSE
   ok:=public.rwx_management_activate_isolated_scope(p_node,p_address,p_expected_revision,p_scope,p_pin,p_broker,p_marker,p_mode,p_expires_ms);
   IF ok IS DISTINCT FROM true THEN RETURN NULL;END IF;
   SELECT revision INTO STRICT rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node;
 END IF;
 SELECT * INTO STRICT r FROM public.rwx_management_route WHERE node_uuid=p_node;
 IF r.valid IS DISTINCT FROM true OR r.identity_pin IS DISTINCT FROM p_pin OR r.broker_digest IS DISTINCT FROM p_broker OR rev<=p_expected_revision OR public.rwx_plain_profile_generation_snapshot()<>p_generation THEN RAISE EXCEPTION 'plain receipt activation CAS refused';END IF;
 INSERT INTO public.rwx_plain_recovery_ledger(node_uuid,operation_id,scope_kind,address,scope_digest,server_pin,broker_digest,route_generation,lifecycle_revision,applied_generation,receipt_digest,node_incarnation,state,dirty_counter,acknowledged_counter)
 VALUES(p_node,p_operation,p_kind,p_address,p_scope,p_pin,p_broker,r.generation,rev,p_generation,p_receipt,p_incarnation,'held',pending.dirty_counter,pending.dirty_counter);
 UPDATE public.rwx_plain_recovery_reservation SET state='committed' WHERE node_uuid=p_node;
 IF p_expires_ms IS NULL OR p_expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'plain receipt activation expired';END IF;
 RETURN jsonb_build_object('revision',rev::text,'routeGeneration',r.generation::text,'appliedGeneration',p_generation::text);
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_recovery_commit_initial(uuid,text,text,text,text,text,text,text,text,bigint,bigint,text,text,bigint) FROM PUBLIC;
-- Ordinary worker admission. Must execute BEFORE any ordinary network send.
-- Managed nodes never receive stale user jobs. A durable signal contains no
-- user data; actual generation also catches missed/acknowledged queue events.
CREATE FUNCTION public.rwx_plain_recovery_admit(p_node uuid,p_kind text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_plain_recovery_ledger%ROWTYPE;pending public.rwx_plain_recovery_reservation%ROWTYPE;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('desire','unsupported','off','read') THEN RAISE EXCEPTION 'plain admission refused';END IF;
 SELECT * INTO s FROM public.rwx_plain_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND THEN
   SELECT * INTO pending FROM public.rwx_plain_recovery_reservation WHERE node_uuid=p_node FOR UPDATE;
   IF NOT FOUND THEN RETURN 'passthrough';END IF;
   IF p_kind='read' THEN RETURN 'passthrough';END IF;
   IF p_kind='off' OR pending.state<>'pending' THEN RETURN 'blocked';END IF;
   IF p_kind='unsupported' THEN UPDATE public.rwx_plain_recovery_reservation SET state='blocked' WHERE node_uuid=p_node;RETURN 'blocked';END IF;
   UPDATE public.rwx_plain_recovery_reservation SET dirty_counter=dirty_counter+1 WHERE node_uuid=p_node;
   RETURN 'queued';
 END IF;
 IF p_kind='read' THEN RETURN 'passthrough';END IF;
 IF p_kind='off' OR s.state='quarantined' THEN RETURN 'blocked';END IF;
 IF p_kind='unsupported' THEN
   UPDATE public.rwx_plain_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;
   IF s.claim_id IS NOT NULL THEN UPDATE public.rwx_plain_recovery_claim_history SET status='quarantined' WHERE claim_id=s.claim_id;END IF;
   RETURN 'blocked';
 END IF;
 UPDATE public.rwx_plain_recovery_ledger SET dirty_counter=dirty_counter+1 WHERE node_uuid=p_node;
 RETURN 'queued';
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_recovery_admit(uuid,text) FROM PUBLIC;
-- Validate same exact enrolled scope under current route revision. Route
-- may move direct<->exact approved broker, never manual proxy or pin change.
-- Caller holds generation lock + ledger row lock; lock node then route/revision.
CREATE FUNCTION public.rwx_plain_recovery_route(p_node uuid,p_scope text,p_kind text,p_operation text,p_address text,p_pin text,p_broker text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE;r public.rwx_management_route%ROWTYPE;rev bigint;
BEGIN
 SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR SHARE;
 IF NOT FOUND OR n.address IS DISTINCT FROM p_address OR n.port IS DISTINCT FROM 2222 OR n.is_disabled IS DISTINCT FROM false THEN RETURN NULL;END IF;
 SELECT * INTO r FROM public.rwx_management_route WHERE node_uuid=p_node FOR SHARE;
 IF NOT FOUND OR r.valid IS DISTINCT FROM true OR r.identity_pin IS DISTINCT FROM p_pin OR r.broker_digest IS DISTINCT FROM p_broker
 OR (n.proxy_url IS NOT NULL AND encode(sha256(convert_to(n.proxy_url,'UTF8')),'hex') IS DISTINCT FROM r.broker_digest) THEN RETURN NULL;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR SHARE;
 IF NOT FOUND OR rev<1 THEN RETURN NULL;END IF;
 IF p_kind='legacy' THEN
  IF NOT EXISTS(SELECT FROM public.rwx_management_legacy_rotation WHERE node_uuid=p_node AND scope_digest=p_scope AND operation_id=p_operation AND server_pin=p_pin AND address=p_address AND state='scoped') THEN RETURN NULL;END IF;
 ELSIF p_kind='new' THEN
  IF NOT EXISTS(SELECT FROM public.rwx_management_isolated_node WHERE node_uuid=p_node AND scope_digest=p_scope AND server_pin=p_pin AND address=p_address) THEN RETURN NULL;END IF;
 ELSE RETURN NULL;END IF;
 RETURN jsonb_build_object('routeGeneration',r.generation::text,'revision',rev::text,'mode',CASE WHEN n.proxy_url IS NULL THEN 'direct' ELSE 'reverse' END);
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_recovery_route(uuid,text,text,text,text,text,text) FROM PUBLIC;
CREATE FUNCTION public.rwx_plain_recovery_claim(p_node uuid,p_claim text,p_expires_ms bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g bigint;s public.rwx_plain_recovery_ledger%ROWTYPE;r jsonb;rg bigint;rev bigint;
BEGIN
 IF p_claim IS NULL OR p_claim !~ '^[0-9a-f]{32}$' OR p_expires_ms IS NULL OR p_expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR p_expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+120000 THEN RETURN NULL;END IF;
 g:=public.rwx_plain_profile_generation_snapshot();PERFORM 1 FROM public.nodes WHERE uuid=p_node FOR SHARE;SELECT * INTO s FROM public.rwx_plain_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR s.state='quarantined' THEN RETURN NULL;END IF;
 IF s.state='claimed' THEN
  IF s.claim_expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN UPDATE public.rwx_plain_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;UPDATE public.rwx_plain_recovery_claim_history SET status='quarantined' WHERE claim_id=s.claim_id;END IF;
  RETURN NULL; -- no takeover of uncertain prior remote attempt
 END IF;
 r:=public.rwx_plain_recovery_route(p_node,s.scope_digest,s.scope_kind,s.operation_id,s.address,s.server_pin,s.broker_digest);
 IF r IS NULL OR NOT public.rwx_plain_profile_eligible(p_node) THEN UPDATE public.rwx_plain_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;RETURN NULL;END IF;
 rg:=(r->>'routeGeneration')::bigint;rev:=(r->>'revision')::bigint;
 IF rg<s.route_generation OR rev<s.lifecycle_revision OR g<s.applied_generation THEN UPDATE public.rwx_plain_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;RETURN NULL;END IF;
 IF g=s.applied_generation AND s.dirty_counter=s.acknowledged_counter THEN RETURN NULL;END IF;
 INSERT INTO public.rwx_plain_recovery_claim_history VALUES(p_claim,p_node,g,'claimed') ON CONFLICT DO NOTHING;IF NOT FOUND THEN RETURN NULL;END IF;
 UPDATE public.rwx_plain_recovery_ledger SET state='claimed',claim_id=p_claim,claim_generation=g,claim_counter=s.dirty_counter,claim_route_generation=rg,claim_lifecycle_revision=rev,claim_expires_ms=p_expires_ms WHERE node_uuid=p_node;
 RETURN jsonb_build_object('nodeUuid',p_node::text,'operationId',s.operation_id,'scopeDigest',s.scope_digest,'serverPin',s.server_pin,'address',s.address,'brokerDigest',s.broker_digest,'nodeIncarnation',s.node_incarnation,'previousReceiptDigest',s.receipt_digest,'appliedGeneration',s.applied_generation::text,'claimId',p_claim,'claimGeneration',g::text,'routeGeneration',rg::text,'revision',rev::text,'mode',r->>'mode');
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_recovery_claim(uuid,text,bigint) FROM PUBLIC;
-- Acknowledge only exact previously claimed generation after real target
-- receipt and recheck. If desired DB generation advanced, record actual
-- applied g and leave ledger dirty for next claimed reconciliation. Target
-- ordinary admission remains held; this is NEVER a lease release.
CREATE FUNCTION public.rwx_plain_recovery_ack(p_node uuid,p_claim text,p_generation bigint,p_receipt text,p_incarnation text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g bigint;s public.rwx_plain_recovery_ledger%ROWTYPE;r jsonb;
BEGIN
 IF p_receipt IS NULL OR p_receipt !~ '^[0-9a-f]{64}$' OR p_incarnation IS NULL OR p_incarnation !~ '^[0-9a-f]{64}$' OR p_generation IS NULL THEN RETURN false;END IF;
 g:=public.rwx_plain_profile_generation_snapshot();PERFORM 1 FROM public.nodes WHERE uuid=p_node FOR SHARE;SELECT * INTO s FROM public.rwx_plain_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR s.state<>'claimed' OR s.claim_id IS DISTINCT FROM p_claim OR s.claim_generation IS DISTINCT FROM p_generation THEN RETURN false;END IF;
 r:=public.rwx_plain_recovery_route(p_node,s.scope_digest,s.scope_kind,s.operation_id,s.address,s.server_pin,s.broker_digest);
 IF r IS NULL OR NOT public.rwx_plain_profile_eligible(p_node) OR (r->>'routeGeneration')::bigint<>s.claim_route_generation OR (r->>'revision')::bigint<>s.claim_lifecycle_revision OR p_incarnation<>s.node_incarnation OR p_generation<s.applied_generation OR g<p_generation OR s.claim_expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN
  UPDATE public.rwx_plain_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;UPDATE public.rwx_plain_recovery_claim_history SET status='quarantined' WHERE claim_id=p_claim;RETURN false;
 END IF;
 UPDATE public.rwx_plain_recovery_ledger SET state='held',applied_generation=p_generation,receipt_digest=p_receipt,acknowledged_counter=s.claim_counter,route_generation=s.claim_route_generation,lifecycle_revision=s.claim_lifecycle_revision,claim_id=NULL,claim_generation=NULL,claim_counter=NULL,claim_route_generation=NULL,claim_lifecycle_revision=NULL,claim_expires_ms=NULL WHERE node_uuid=p_node;
 UPDATE public.rwx_plain_recovery_claim_history SET status='acked' WHERE claim_id=p_claim AND status='claimed';IF NOT FOUND THEN RAISE EXCEPTION 'plain claim history refused';END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_recovery_ack(uuid,text,bigint,text,text) FROM PUBLIC;
