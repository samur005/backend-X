-- Optional staged OLD node rotation; only ordinary enabled null-proxy
-- unmanaged targets. No profile, host, user, subscription or data-plane writes.
BEGIN;
CREATE TABLE public.rwx_management_legacy_rotation (
 node_uuid uuid PRIMARY KEY,
 operation_id text NOT NULL UNIQUE CHECK(operation_id ~ '^[0-9a-f]{32}$'),
 address text NOT NULL,
 old_server_pin text NOT NULL CHECK(old_server_pin ~ '^[0-9a-f]{64}$'),
 old_ca_pin text NOT NULL CHECK(old_ca_pin ~ '^[0-9a-f]{64}$'),
 old_jwt_pin text NOT NULL CHECK(old_jwt_pin ~ '^[0-9a-f]{64}$'),
 server_pin text NOT NULL CHECK(server_pin ~ '^[0-9a-f]{64}$'),
 ca_pin text NOT NULL CHECK(ca_pin ~ '^[0-9a-f]{64}$'),
 client_pin text NOT NULL CHECK(client_pin ~ '^[0-9a-f]{64}$'),
 jwt_pin text NOT NULL CHECK(jwt_pin ~ '^[0-9a-f]{64}$'),
 scope_digest text NOT NULL UNIQUE CHECK(scope_digest ~ '^[0-9a-f]{64}$'),
 state text NOT NULL CHECK(state IN ('prepared','scoped','rollback_pending','rolled_back')),
 phase_revision bigint NOT NULL CHECK(phase_revision>0),
 CHECK(old_server_pin<>server_pin AND old_ca_pin<>ca_pin AND old_jwt_pin<>jwt_pin)
);
REVOKE ALL ON public.rwx_management_legacy_rotation FROM PUBLIC;
-- Permanent public-only identity reservation across both fresh and rotated
-- scopes, including cancelled/rolled-back credentials. No reused issuer keys.
CREATE TABLE public.rwx_management_scope_identity_history (
 fingerprint text PRIMARY KEY CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 node_uuid uuid NOT NULL,
 key_kind text NOT NULL CHECK(key_kind IN ('server','ca','client','jwt'))
);
REVOKE ALL ON public.rwx_management_scope_identity_history FROM PUBLIC;
INSERT INTO public.rwx_management_scope_identity_history
 SELECT keys.fingerprint,i.node_uuid,keys.kind FROM public.rwx_management_isolated_node i
 CROSS JOIN LATERAL (VALUES(i.server_pin,'server'),(i.ca_pin,'ca'),(i.client_pin,'client'),(i.jwt_pin,'jwt')) keys(fingerprint,kind);
CREATE FUNCTION public.rwx_management_scope_identity_reserve() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='rwx_management_isolated_node' AND EXISTS(SELECT 1 FROM public.rwx_management_legacy_rotation WHERE node_uuid=NEW.node_uuid)
 THEN RAISE EXCEPTION 'Existing legacy rotation scope';END IF;
 IF TG_TABLE_NAME='rwx_management_legacy_rotation' AND EXISTS(SELECT 1 FROM public.rwx_management_isolated_node WHERE node_uuid=NEW.node_uuid)
 THEN RAISE EXCEPTION 'Existing new node scope';END IF;
 INSERT INTO public.rwx_management_scope_identity_history VALUES
 (NEW.server_pin,NEW.node_uuid,'server'),(NEW.ca_pin,NEW.node_uuid,'ca'),
 (NEW.client_pin,NEW.node_uuid,'client'),(NEW.jwt_pin,NEW.node_uuid,'jwt');
 RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_scope_identity_reserve() FROM PUBLIC;
CREATE TRIGGER rwx_scope_new_reserve BEFORE INSERT ON public.rwx_management_isolated_node FOR EACH ROW EXECUTE FUNCTION public.rwx_management_scope_identity_reserve();
CREATE TRIGGER rwx_scope_legacy_reserve BEFORE INSERT ON public.rwx_management_legacy_rotation FOR EACH ROW EXECUTE FUNCTION public.rwx_management_scope_identity_reserve();
CREATE FUNCTION public.rwx_management_scope_history_immutable() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Scope identity history is immutable'; END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_scope_history_immutable() FROM PUBLIC;
CREATE TRIGGER rwx_scope_history_immutable BEFORE UPDATE OR DELETE ON public.rwx_management_scope_identity_history FOR EACH ROW EXECUTE FUNCTION public.rwx_management_scope_history_immutable();

CREATE FUNCTION public.rwx_management_legacy_rotation_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Legacy rotation history is immutable'; END IF;
 IF (to_jsonb(NEW)-'state'-'phase_revision') IS DISTINCT FROM (to_jsonb(OLD)-'state'-'phase_revision')
 OR current_setting('rwx.legacy_rotation_op',true) IS DISTINCT FROM OLD.operation_id
 OR NOT ((OLD.state='prepared' AND NEW.state IN ('scoped','rolled_back'))
 OR (OLD.state='scoped' AND NEW.state IN ('scoped','rollback_pending'))
 OR (OLD.state='rollback_pending' AND NEW.state='rolled_back'))
 OR NEW.phase_revision<OLD.phase_revision THEN RAISE EXCEPTION 'Legacy rotation transition refused';END IF;
 RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_legacy_rotation_guard() FROM PUBLIC;
CREATE TRIGGER rwx_legacy_rotation_immutable BEFORE UPDATE OR DELETE ON public.rwx_management_legacy_rotation FOR EACH ROW EXECUTE FUNCTION public.rwx_management_legacy_rotation_guard();

-- Product operations cannot alter the transport/address/enable during a
-- pending credential cutover. Other ordinary status/profile data unaffected.
CREATE FUNCTION public.rwx_management_legacy_nodes_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t public.rwx_management_legacy_rotation%ROWTYPE;
BEGIN
 SELECT * INTO t FROM public.rwx_management_legacy_rotation WHERE node_uuid=OLD.uuid;
 IF NOT FOUND OR t.state='rolled_back' THEN IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Active legacy rotation scope cannot be deleted';END IF;
 IF OLD.uuid IS DISTINCT FROM NEW.uuid OR OLD.address IS DISTINCT FROM NEW.address OR OLD.port IS DISTINCT FROM NEW.port
 THEN RAISE EXCEPTION 'Legacy scoped identity cannot be changed';END IF;
 IF t.state IN ('prepared','rollback_pending') AND (OLD.proxy_url IS DISTINCT FROM NEW.proxy_url OR OLD.is_disabled IS DISTINCT FROM NEW.is_disabled)
 AND current_setting('rwx.legacy_rotation_op',true) IS DISTINCT FROM t.operation_id
 THEN RAISE EXCEPTION 'Legacy credential cutover is quarantined';END IF;
 RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_legacy_nodes_guard() FROM PUBLIC;
CREATE TRIGGER rwx_legacy_nodes_guard BEFORE UPDATE OF uuid,address,port,proxy_url,is_disabled OR DELETE ON public.nodes FOR EACH ROW EXECUTE FUNCTION public.rwx_management_legacy_nodes_guard();

CREATE FUNCTION public.rwx_management_legacy_route_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t public.rwx_management_legacy_rotation%ROWTYPE; u uuid;
BEGIN
 u:=CASE WHEN TG_OP='INSERT' THEN NEW.node_uuid ELSE OLD.node_uuid END;
 SELECT * INTO t FROM public.rwx_management_legacy_rotation WHERE node_uuid=u;
 IF NOT FOUND OR t.state='rolled_back' THEN IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;END IF;
 IF TG_OP='INSERT' AND (t.state<>'scoped' OR current_setting('rwx.legacy_rotation_op',true) IS DISTINCT FROM t.operation_id)
 THEN RAISE EXCEPTION 'Legacy rotation enrollment writer refused'; END IF;
 IF TG_OP='DELETE' AND (t.state<>'rollback_pending' OR current_setting('rwx.legacy_rotation_op',true) IS DISTINCT FROM t.operation_id)
 THEN RAISE EXCEPTION 'Legacy rotation detach writer refused'; END IF;
 IF TG_OP='UPDATE' AND t.state IN ('prepared','rollback_pending') AND current_setting('rwx.legacy_rotation_op',true) IS DISTINCT FROM t.operation_id
 THEN RAISE EXCEPTION 'Legacy rotation route writer refused';END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_legacy_route_guard() FROM PUBLIC;
CREATE TRIGGER rwx_legacy_route_guard BEFORE INSERT OR UPDATE OR DELETE ON public.rwx_management_route FOR EACH ROW EXECUTE FUNCTION public.rwx_management_legacy_route_guard();

CREATE FUNCTION public.rwx_management_legacy_begin(
 wanted uuid,wanted_addr text,expected_rev bigint,operation text,old_server text,old_ca text,old_jwt text,
 new_server text,new_ca text,new_client text,new_jwt text,new_scope text,expires_ms bigint
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE;rev bigint;next_rev bigint;
BEGIN
 IF wanted IS NULL OR wanted_addr IS NULL OR expected_rev IS NULL OR expected_rev<1 OR operation IS NULL OR operation !~ '^[0-9a-f]{32}$'
 OR old_server IS NULL OR old_ca IS NULL OR old_jwt IS NULL OR new_server IS NULL OR new_ca IS NULL OR new_client IS NULL OR new_jwt IS NULL OR new_scope IS NULL OR expires_ms IS NULL OR expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN NULL;END IF;
 SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;
 IF NOT FOUND OR n.address IS DISTINCT FROM wanted_addr OR n.port IS DISTINCT FROM 2222 OR n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS NOT NULL
 OR EXISTS(SELECT 1 FROM public.rwx_management_route WHERE node_uuid=wanted) OR EXISTS(SELECT 1 FROM public.rwx_management_isolated_node WHERE node_uuid=wanted)
 OR EXISTS(SELECT 1 FROM public.rwx_management_legacy_rotation WHERE node_uuid=wanted)
 OR EXISTS(SELECT 1 FROM public.rwx_management_identity_history WHERE identity_pin=new_server) THEN RETURN NULL;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR rev IS DISTINCT FROM expected_rev OR expires_ms IS NULL OR expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN NULL;END IF;
 next_rev:=nextval('public.rwx_management_lifecycle_revision_seq');
 INSERT INTO public.rwx_management_legacy_rotation VALUES(wanted,operation,wanted_addr,old_server,old_ca,old_jwt,new_server,new_ca,new_client,new_jwt,new_scope,'prepared',next_rev);
 UPDATE public.rwx_management_lifecycle_revision SET revision=next_rev WHERE node_uuid=wanted;
 IF expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'Expired legacy rotation proof';END IF;
 RETURN next_rev;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_legacy_begin(uuid,text,bigint,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;

CREATE FUNCTION public.rwx_management_legacy_commit(
 wanted uuid,operation text,expected_rev bigint,expected_scope text,broker_digest text,marker text,mode text,expires_ms bigint
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE;t public.rwx_management_legacy_rotation%ROWTYPE;rev bigint;next_rev bigint;ok boolean;
BEGIN
 IF expected_rev IS NULL OR operation IS NULL OR expected_scope IS NULL OR broker_digest IS NULL OR mode IS NULL OR mode NOT IN ('direct','reverse')
 OR (mode='direct' AND marker IS NOT NULL) OR (mode='reverse' AND marker IS NULL)
 OR expires_ms IS NULL OR expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN NULL;END IF;
 SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;
 IF NOT FOUND OR n.port IS DISTINCT FROM 2222 OR n.is_disabled IS DISTINCT FROM false OR n.proxy_url IS NOT NULL THEN RETURN NULL;END IF;
 SELECT * INTO t FROM public.rwx_management_legacy_rotation WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR t.state<>'prepared' OR t.operation_id IS DISTINCT FROM operation OR t.scope_digest IS DISTINCT FROM expected_scope OR t.address IS DISTINCT FROM n.address OR t.phase_revision IS DISTINCT FROM expected_rev THEN RETURN NULL;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR rev IS DISTINCT FROM expected_rev OR EXISTS(SELECT 1 FROM public.rwx_management_route WHERE node_uuid=wanted) OR expires_ms IS NULL OR expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN NULL;END IF;
 PERFORM set_config('rwx.legacy_rotation_op',operation,true);
 UPDATE public.rwx_management_legacy_rotation SET state='scoped' WHERE node_uuid=wanted;
 IF mode='direct' THEN ok:=public.rwx_management_lifecycle_commit(wanted,t.address,expected_rev,NULL,'enroll',t.server_pin,broker_digest,expires_ms);
 ELSE ok:=public.rwx_management_lifecycle_bootstrap(wanted,t.address,expected_rev,t.server_pin,broker_digest,marker,expires_ms);END IF;
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Legacy rotation activation aborted';END IF;
 SELECT revision INTO next_rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted;
 IF next_rev IS NULL OR next_rev<=rev THEN RAISE EXCEPTION 'Legacy rotation revision failed';END IF;
 UPDATE public.rwx_management_legacy_rotation SET phase_revision=next_rev WHERE node_uuid=wanted;
 IF expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'Expired legacy rotation proof';END IF;PERFORM set_config('rwx.legacy_rotation_op','',true);RETURN next_rev;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_legacy_commit(uuid,text,bigint,text,text,text,text,bigint) FROM PUBLIC;

CREATE FUNCTION public.rwx_management_legacy_cancel(wanted uuid,operation text,expected_rev bigint,expires_ms bigint)
 RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE;t public.rwx_management_legacy_rotation%ROWTYPE;rev bigint;next_rev bigint;
BEGIN
 SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;IF NOT FOUND OR n.proxy_url IS NOT NULL OR n.is_disabled IS DISTINCT FROM false THEN RETURN NULL;END IF;
 SELECT * INTO t FROM public.rwx_management_legacy_rotation WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR t.state<>'prepared' OR t.operation_id IS DISTINCT FROM operation OR t.phase_revision IS DISTINCT FROM expected_rev THEN RETURN NULL;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR rev IS DISTINCT FROM expected_rev OR EXISTS(SELECT 1 FROM public.rwx_management_route WHERE node_uuid=wanted) OR expires_ms IS NULL OR expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN NULL;END IF;
 PERFORM set_config('rwx.legacy_rotation_op',operation,true);
 next_rev:=nextval('public.rwx_management_lifecycle_revision_seq');
 UPDATE public.rwx_management_legacy_rotation SET state='rolled_back',phase_revision=next_rev WHERE node_uuid=wanted;
 UPDATE public.rwx_management_lifecycle_revision SET revision=next_rev WHERE node_uuid=wanted;IF expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'Expired legacy rotation proof';END IF;PERFORM set_config('rwx.legacy_rotation_op','',true);RETURN next_rev;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_legacy_cancel(uuid,text,bigint,bigint) FROM PUBLIC;

CREATE FUNCTION public.rwx_management_legacy_begin_rollback(wanted uuid,operation text,expected_rev bigint,expected_gen bigint,expected_proxy text,expires_ms bigint)
 RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE;t public.rwx_management_legacy_rotation%ROWTYPE;r public.rwx_management_route%ROWTYPE;rev bigint;next_rev bigint;
BEGIN
 SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;IF NOT FOUND OR n.proxy_url IS DISTINCT FROM expected_proxy OR n.is_disabled IS DISTINCT FROM false THEN RETURN NULL;END IF;
 SELECT * INTO t FROM public.rwx_management_legacy_rotation WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR t.state<>'scoped' OR t.operation_id IS DISTINCT FROM operation THEN RETURN NULL;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR rev IS DISTINCT FROM expected_rev THEN RETURN NULL;END IF;
 SELECT * INTO r FROM public.rwx_management_route WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR r.generation IS DISTINCT FROM expected_gen OR r.valid IS DISTINCT FROM true OR r.identity_pin IS DISTINCT FROM t.server_pin
 OR (expected_proxy IS NOT NULL AND encode(sha256(convert_to(expected_proxy,'UTF8')),'hex') IS DISTINCT FROM r.broker_digest) OR expires_ms IS NULL OR expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN NULL;END IF;
 PERFORM set_config('rwx.legacy_rotation_op',operation,true);
 next_rev:=nextval('public.rwx_management_lifecycle_revision_seq');
 UPDATE public.rwx_management_legacy_rotation SET state='rollback_pending',phase_revision=next_rev WHERE node_uuid=wanted;
 UPDATE public.rwx_management_lifecycle_revision SET revision=next_rev WHERE node_uuid=wanted;IF expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'Expired legacy rotation proof';END IF;PERFORM set_config('rwx.legacy_rotation_op','',true);RETURN next_rev;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_legacy_begin_rollback(uuid,text,bigint,bigint,text,bigint) FROM PUBLIC;

CREATE FUNCTION public.rwx_management_legacy_finish_rollback(wanted uuid,operation text,expected_rev bigint,expected_gen bigint,expected_proxy text,expires_ms bigint)
 RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n public.nodes%ROWTYPE;t public.rwx_management_legacy_rotation%ROWTYPE;r public.rwx_management_route%ROWTYPE;rev bigint;next_rev bigint;
BEGIN
 SELECT * INTO n FROM public.nodes WHERE uuid=wanted FOR UPDATE;IF NOT FOUND OR n.proxy_url IS DISTINCT FROM expected_proxy OR n.is_disabled IS DISTINCT FROM false THEN RETURN NULL;END IF;
 SELECT * INTO t FROM public.rwx_management_legacy_rotation WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR t.state<>'rollback_pending' OR t.operation_id IS DISTINCT FROM operation OR t.phase_revision IS DISTINCT FROM expected_rev THEN RETURN NULL;END IF;
 SELECT revision INTO rev FROM public.rwx_management_lifecycle_revision WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR rev IS DISTINCT FROM expected_rev THEN RETURN NULL;END IF;
 SELECT * INTO r FROM public.rwx_management_route WHERE node_uuid=wanted FOR UPDATE;
 IF NOT FOUND OR r.generation IS DISTINCT FROM expected_gen OR r.valid IS DISTINCT FROM true OR r.identity_pin IS DISTINCT FROM t.server_pin
 OR (expected_proxy IS NOT NULL AND encode(sha256(convert_to(expected_proxy,'UTF8')),'hex') IS DISTINCT FROM r.broker_digest) OR expires_ms IS NULL OR expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 OR expires_ms>EXTRACT(epoch FROM clock_timestamp())*1000+30000 THEN RETURN NULL;END IF;
 PERFORM set_config('rwx.legacy_rotation_op',operation,true);
 DELETE FROM public.rwx_management_route WHERE node_uuid=wanted;
 UPDATE public.nodes SET proxy_url=NULL WHERE uuid=wanted;
 next_rev:=nextval('public.rwx_management_lifecycle_revision_seq');
 UPDATE public.rwx_management_legacy_rotation SET state='rolled_back',phase_revision=next_rev WHERE node_uuid=wanted;
 UPDATE public.rwx_management_lifecycle_revision SET revision=next_rev WHERE node_uuid=wanted;IF expires_ms<EXTRACT(epoch FROM clock_timestamp())*1000 THEN RAISE EXCEPTION 'Expired legacy rotation proof';END IF;PERFORM set_config('rwx.legacy_rotation_op','',true);RETURN next_rev;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_legacy_finish_rollback(uuid,text,bigint,bigint,text,bigint) FROM PUBLIC;
COMMIT;
