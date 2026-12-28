-- Staged v2-mixed recovery ledger. Holds durable intent and generation for
-- private authenticated Xray application; does not activate a route, release
-- a target lease, grant any runtime privilege or arm a scheduler.
CREATE TABLE public.rwx_mixed_recovery_ledger(
 node_uuid uuid PRIMARY KEY REFERENCES public.nodes(uuid) ON DELETE RESTRICT,
 operation_id text UNIQUE NOT NULL CHECK(operation_id ~ '^[0-9a-f]{32}$'),
 scope_digest text NOT NULL CHECK(scope_digest ~ '^[0-9a-f]{64}$'),
 address text NOT NULL,
 expected_revision bigint NOT NULL CHECK(expected_revision>0),
 state text NOT NULL CHECK(state IN ('reserved','claimed','held','quarantined')),
 applied_generation bigint CHECK(applied_generation>0),
 receipt_digest text CHECK(receipt_digest ~ '^[0-9a-f]{64}$'),
 asset_generation text CHECK(asset_generation ~ '^[0-9a-f]{64}$'),
 node_incarnation text CHECK(node_incarnation ~ '^[0-9a-f]{64}$'),
 dirty_counter bigint NOT NULL DEFAULT 0 CHECK(dirty_counter>=0),
 acknowledged_counter bigint NOT NULL DEFAULT 0 CHECK(acknowledged_counter>=0 AND acknowledged_counter<=dirty_counter),
 claim_id text CHECK(claim_id ~ '^[0-9a-f]{32}$'),
 claim_generation bigint CHECK(claim_generation>0),
 claim_asset text CHECK(claim_asset ~ '^[0-9a-f]{64}$'),
 claim_counter bigint CHECK(claim_counter>=0),
 claim_challenge text CHECK(claim_challenge ~ '^[0-9a-f]{64}$'),
 claim_expires_ms bigint,
 CHECK((applied_generation IS NULL)=(receipt_digest IS NULL) AND (applied_generation IS NULL)=(asset_generation IS NULL) AND (applied_generation IS NULL)=(node_incarnation IS NULL)),
 CHECK((claim_id IS NULL)=(claim_generation IS NULL) AND (claim_id IS NULL)=(claim_asset IS NULL) AND (claim_id IS NULL)=(claim_counter IS NULL) AND (claim_id IS NULL)=(claim_expires_ms IS NULL)),
 CHECK((state='reserved' AND applied_generation IS NULL AND claim_id IS NULL) OR (state='claimed' AND claim_id IS NOT NULL) OR (state='held' AND applied_generation IS NOT NULL AND claim_id IS NULL) OR state='quarantined')
);
REVOKE ALL ON public.rwx_mixed_recovery_ledger FROM PUBLIC;
CREATE TABLE public.rwx_mixed_claim_history (
 claim_id text PRIMARY KEY CHECK(claim_id ~ '^[0-9a-f]{32}$'),node_uuid uuid NOT NULL REFERENCES public.rwx_mixed_recovery_ledger(node_uuid) ON DELETE RESTRICT,
 generation bigint NOT NULL CHECK(generation>0),status text NOT NULL CHECK(status IN ('claimed','acked','quarantined'))
);
REVOKE ALL ON public.rwx_mixed_claim_history FROM PUBLIC;
-- V1 cannot reserve the same node concurrently; callers entering either
-- reservation already obtain the same conservative generation lock.
CREATE FUNCTION public.rwx_mixed_refuse_plain_overlap() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.rwx_plain_profile_generation_snapshot();
 IF EXISTS(SELECT FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=NEW.node_uuid OR operation_id=NEW.operation_id) THEN RAISE EXCEPTION 'mixed recovery already reserved';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_refuse_plain_overlap() FROM PUBLIC;
CREATE TRIGGER rwx_mixed_refuse_plain_reservation BEFORE INSERT ON public.rwx_plain_recovery_reservation FOR EACH ROW EXECUTE FUNCTION public.rwx_mixed_refuse_plain_overlap();
CREATE FUNCTION public.rwx_mixed_recovery_reserve(p_node uuid,p_operation text,p_scope text,p_server text,p_ca text,p_client text,p_jwt text,p_revision bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE; rev bigint; expected text;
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
 IF expected IS DISTINCT FROM p_scope THEN RETURN false;END IF;
 INSERT INTO public.rwx_mixed_recovery_ledger(node_uuid,operation_id,scope_digest,address,expected_revision,state) VALUES(p_node,p_operation,p_scope,n.address,rev,'reserved') ON CONFLICT DO NOTHING;RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_reserve(uuid,text,text,text,text,text,text,bigint) FROM PUBLIC;
-- Root coordinator only. A durable, exclusive claim before the network call.
-- An asset-only change creates a fresh global epoch under its exclusive lock.
CREATE FUNCTION public.rwx_mixed_recovery_claim(p_node uuid,p_operation text,p_scope text,p_claim text,p_asset text,p_previous text,p_expires_ms bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_mixed_recovery_ledger%ROWTYPE;n public.nodes%ROWTYPE;rev bigint;g bigint;
BEGIN
 IF p_claim IS NULL OR p_claim !~ '^[0-9a-f]{32}$' OR p_asset IS NULL OR p_asset !~ '^[0-9a-f]{64}$' OR p_expires_ms IS NULL OR p_expires_ms<=EXTRACT(epoch FROM clock_timestamp())*1000 OR p_expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+120000 THEN RETURN NULL;END IF;
 g:=public.rwx_plain_profile_generation_snapshot();SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR SHARE;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR SHARE;
 SELECT * INTO s FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR s.operation_id IS DISTINCT FROM p_operation OR s.scope_digest IS DISTINCT FROM p_scope OR s.state NOT IN ('reserved','held') OR s.receipt_digest IS DISTINCT FROM p_previous THEN RETURN NULL;END IF;
 IF n.address IS DISTINCT FROM s.address OR n.port IS DISTINCT FROM 2222 OR n.proxy_url IS NOT NULL OR n.is_disabled IS DISTINCT FROM false OR rev IS DISTINCT FROM s.expected_revision OR NOT public.rwx_plain_profile_eligible(p_node) OR EXISTS(SELECT FROM public.rwx_management_route WHERE node_uuid=p_node) THEN UPDATE public.rwx_mixed_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;RETURN NULL;END IF;
 IF s.applied_generation IS NOT NULL AND g<s.applied_generation THEN RETURN NULL;END IF;
 IF s.applied_generation=g AND s.asset_generation=p_asset AND s.dirty_counter=s.acknowledged_counter THEN RETURN NULL;END IF;
 IF s.applied_generation=g THEN g:=nextval('public.rwx_plain_profile_generation_seq'::regclass);END IF;
 INSERT INTO public.rwx_mixed_claim_history VALUES(p_claim,p_node,g,'claimed') ON CONFLICT DO NOTHING;IF NOT FOUND THEN RETURN NULL;END IF;
 UPDATE public.rwx_mixed_recovery_ledger SET state='claimed',claim_id=p_claim,claim_generation=g,claim_asset=p_asset,claim_counter=s.dirty_counter,claim_challenge=NULL,claim_expires_ms=p_expires_ms WHERE node_uuid=p_node;
 RETURN jsonb_build_object('claimId',p_claim,'generation',g::text,'assetGeneration',p_asset,'previousReceiptDigest',s.receipt_digest);
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_claim(uuid,text,text,text,text,text,bigint) FROM PUBLIC;
CREATE FUNCTION public.rwx_mixed_recovery_bind(p_node uuid,p_claim text,p_generation bigint,p_asset text,p_challenge text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_challenge IS NULL OR p_challenge !~ '^[0-9a-f]{64}$' OR public.rwx_plain_profile_generation_snapshot() IS DISTINCT FROM p_generation THEN RETURN false;END IF;
 UPDATE public.rwx_mixed_recovery_ledger SET claim_challenge=p_challenge WHERE node_uuid=p_node AND state='claimed' AND claim_id=p_claim AND claim_generation=p_generation AND claim_asset=p_asset AND claim_challenge IS NULL AND claim_expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000;RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_bind(uuid,text,bigint,text,text) FROM PUBLIC;
-- Only invoked inside exact mixed body/asset revalidation transaction after
-- authentic target receipt, recheck and independent data proof. This commits
-- applied-state ledger only; does not give a managed route or release lease.
CREATE FUNCTION public.rwx_mixed_recovery_ack(p_node uuid,p_claim text,p_generation bigint,p_asset text,p_challenge text,p_receipt text,p_incarnation text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_mixed_recovery_ledger%ROWTYPE;n public.nodes%ROWTYPE;rev bigint;g bigint;
BEGIN
 IF p_receipt IS NULL OR p_receipt !~ '^[0-9a-f]{64}$' OR p_incarnation IS NULL OR p_incarnation !~ '^[0-9a-f]{64}$' OR p_challenge IS NULL OR p_challenge !~ '^[0-9a-f]{64}$' THEN RETURN false;END IF;
 g:=public.rwx_plain_profile_generation_snapshot();SELECT * INTO n FROM public.nodes WHERE uuid=p_node FOR SHARE;SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=p_node FOR SHARE;
 SELECT * INTO s FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND OR s.state<>'claimed' OR s.claim_id IS DISTINCT FROM p_claim OR s.claim_generation IS DISTINCT FROM p_generation OR s.claim_asset IS DISTINCT FROM p_asset OR s.claim_challenge IS DISTINCT FROM p_challenge OR g IS DISTINCT FROM p_generation OR s.claim_expires_ms<=EXTRACT(epoch FROM clock_timestamp())*1000 OR (s.node_incarnation IS NOT NULL AND s.node_incarnation IS DISTINCT FROM p_incarnation) OR n.address IS DISTINCT FROM s.address OR n.port IS DISTINCT FROM 2222 OR n.proxy_url IS NOT NULL OR n.is_disabled IS DISTINCT FROM false OR rev IS DISTINCT FROM s.expected_revision OR NOT public.rwx_plain_profile_eligible(p_node) OR EXISTS(SELECT FROM public.rwx_management_route WHERE node_uuid=p_node) THEN RETURN false;END IF;
 UPDATE public.rwx_mixed_claim_history SET status='acked' WHERE claim_id=p_claim AND status='claimed';IF NOT FOUND THEN RAISE EXCEPTION 'mixed claim history refused';END IF;
 UPDATE public.rwx_mixed_recovery_ledger SET state='held',applied_generation=p_generation,receipt_digest=p_receipt,asset_generation=p_asset,node_incarnation=p_incarnation,acknowledged_counter=s.claim_counter,claim_id=NULL,claim_generation=NULL,claim_asset=NULL,claim_counter=NULL,claim_challenge=NULL,claim_expires_ms=NULL WHERE node_uuid=p_node;RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_ack(uuid,text,bigint,text,text,text,text) FROM PUBLIC;
-- All ordinary mutation attempts for a mixed-reserved node must enter the
-- existing admission point; no legacy passthrough. This is not a fleet fence.
CREATE FUNCTION public.rwx_mixed_recovery_admit(p_node uuid,p_kind text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_mixed_recovery_ledger%ROWTYPE;
BEGIN
 SELECT * INTO s FROM public.rwx_mixed_recovery_ledger WHERE node_uuid=p_node FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF p_kind='read' THEN RETURN 'passthrough';END IF;
 IF p_kind='off' OR s.state='quarantined' THEN RETURN 'blocked';END IF;
 IF p_kind='unsupported' THEN UPDATE public.rwx_mixed_recovery_ledger SET state='quarantined' WHERE node_uuid=p_node;IF s.claim_id IS NOT NULL THEN UPDATE public.rwx_mixed_claim_history SET status='quarantined' WHERE claim_id=s.claim_id;END IF;RETURN 'blocked';END IF;
 IF p_kind<>'desire' OR p_kind IS NULL THEN RAISE EXCEPTION 'mixed admission refused';END IF;
 UPDATE public.rwx_mixed_recovery_ledger SET dirty_counter=dirty_counter+1 WHERE node_uuid=p_node;RETURN 'queued';
END $$;
REVOKE ALL ON FUNCTION public.rwx_mixed_recovery_admit(uuid,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.rwx_plain_recovery_admit(p_node uuid,p_kind text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.rwx_plain_recovery_ledger%ROWTYPE;pending public.rwx_plain_recovery_reservation%ROWTYPE;mixed text;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('desire','unsupported','off','read') THEN RAISE EXCEPTION 'plain admission refused';END IF;
 mixed:=public.rwx_mixed_recovery_admit(p_node,p_kind);IF mixed IS NOT NULL THEN RETURN mixed;END IF;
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
