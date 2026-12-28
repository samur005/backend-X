-- Staged migration only. No runtime grant/activation or route/user mutation.
-- Database-wide conservative epoch for *plain Xray* effective profile inputs.
-- Shared writer lock is compatible with every other writer; snapshot reader
-- takes the exclusive lock briefly, never during node network operations.
CREATE SEQUENCE public.rwx_plain_profile_generation_seq AS bigint START WITH 1 INCREMENT BY 1 CACHE 1 NO CYCLE;
SELECT pg_catalog.setval('public.rwx_plain_profile_generation_seq'::pg_catalog.regclass,1,true);
REVOKE ALL ON SEQUENCE public.rwx_plain_profile_generation_seq FROM PUBLIC;
CREATE FUNCTION public.rwx_plain_profile_generation_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock_shared(1381455952,1);
    PERFORM pg_catalog.nextval('public.rwx_plain_profile_generation_seq'::pg_catalog.regclass);
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_profile_generation_write() FROM PUBLIC;
-- Before each statement, including writes that ultimately touch no rows or
-- roll back. Such false retries are safe. TRUNCATE/DDL are maintenance-only;
-- concurrent table locks can conservatively deadlock/abort the snapshot.
CREATE TRIGGER rwx_plain_generation_nodes_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.nodes FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_nodes_u BEFORE UPDATE OF id,uuid,name,address,port,active_config_profile_uuid,active_plugin_uuid,is_disabled,country_code,tags,integration_uuids ON public.nodes FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_users_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_users_u BEFORE UPDATE OF id,status,vless_uuid,trojan_password,ss_password ON public.users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
-- Product reads config_profiles, config_profile_snippets, active inbound
-- assignment, the inbound tag join, and members of internal squads.
CREATE TRIGGER rwx_plain_generation_profiles BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.config_profiles FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_snippets BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.config_profile_snippets FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_inbounds BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.config_profile_inbounds FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_inbound_nodes BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.config_profile_inbounds_to_nodes FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_squad_members BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.internal_squad_members FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_squad_inbounds BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.internal_squad_inbounds FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
-- Sidecar assignments make this proof INELIGIBLE even if disabled; changes
-- in assignment must invalidate the previous plain-node eligibility result.
CREATE TRIGGER rwx_plain_generation_qwdtt_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.qwdtt_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_qwdtt_u BEFORE UPDATE OF node_uuids ON public.qwdtt_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_awg_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.awg_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_awg_u BEFORE UPDATE OF node_uuid ON public.awg_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_olcrtc_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.olcrtc_servers FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_olcrtc_u BEFORE UPDATE OF node_uuid ON public.olcrtc_servers FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_anytls_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.anytls_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_anytls_u BEFORE UPDATE OF node_uuid ON public.anytls_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_mieru_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.mieru_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_mieru_u BEFORE UPDATE OF node_uuid ON public.mieru_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_naive_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.naive_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_plain_generation_naive_u BEFORE UPDATE OF node_uuid ON public.naive_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
-- Snapshot and final CAS must call this in a fresh explicit READ COMMITTED
-- transaction and perform subsequent SELECTs AFTER lock acquisition.
-- REPEATABLE READ/SERIALIZABLE may capture a stale MVCC snapshot while waiting.
CREATE FUNCTION public.rwx_plain_profile_generation_snapshot() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g bigint;
BEGIN
    IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'plain profile generation requires read committed';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(1381455952,1);
    SELECT last_value INTO STRICT g FROM public.rwx_plain_profile_generation_seq;
    RETURN g;
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_profile_generation_snapshot() FROM PUBLIC;
-- Plain eligibility checks only; exact desired profile body, external file
-- rejection and target runtime proof are separate mandatory requirements.
CREATE FUNCTION public.rwx_plain_profile_eligible(p_node uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE eligible boolean;
BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_locks WHERE locktype='advisory' AND classid=1381455952::oid AND objid=1::oid AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_catalog.pg_backend_pid()) THEN
        RAISE EXCEPTION 'plain profile generation lock unavailable';
    END IF;
    SELECT EXISTS(
      SELECT FROM public.nodes n
      WHERE n.uuid=p_node AND NOT n.is_disabled AND n.active_config_profile_uuid IS NOT NULL
        AND n.active_plugin_uuid IS NULL AND cardinality(n.integration_uuids)=0
        AND EXISTS(SELECT FROM public.config_profile_inbounds_to_nodes a JOIN public.config_profile_inbounds b ON b.uuid=a.config_profile_inbound_uuid WHERE a.node_uuid=n.uuid AND b.profile_uuid=n.active_config_profile_uuid)
        AND NOT EXISTS(SELECT FROM public.config_profile_inbounds_to_nodes a JOIN public.config_profile_inbounds b ON b.uuid=a.config_profile_inbound_uuid WHERE a.node_uuid=n.uuid AND b.profile_uuid<>n.active_config_profile_uuid)
        AND NOT EXISTS(SELECT FROM public.qwdtt_settings q WHERE n.uuid=ANY(q.node_uuids))
        AND NOT EXISTS(SELECT FROM public.awg_instances a WHERE a.node_uuid=n.uuid)
        AND NOT EXISTS(SELECT FROM public.olcrtc_servers a WHERE a.node_uuid=n.uuid)
        AND NOT EXISTS(SELECT FROM public.anytls_instances a WHERE a.node_uuid=n.uuid)
        AND NOT EXISTS(SELECT FROM public.mieru_instances a WHERE a.node_uuid=n.uuid)
        AND NOT EXISTS(SELECT FROM public.naive_instances a WHERE a.node_uuid=n.uuid)
    ) INTO STRICT eligible;
    RETURN eligible;
END $$;
REVOKE ALL ON FUNCTION public.rwx_plain_profile_eligible(uuid) FROM PUBLIC;
-- No default grant. Runtime role must be independently non-owner and unable
-- to ALTER/DISABLE triggers, change sequence, or use session_replication_role.
