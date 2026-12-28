-- Additional exact desired-state inputs for separately commissioned combined
-- qWDTT/Mieru scope. Existing plain eligibility is untouched. No public grants.
CREATE TRIGGER rwx_combined_generation_user_sidecar_u BEFORE UPDATE OF username,expire_at,hwid_device_limit ON public.users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_combined_generation_qwdtt_settings_u BEFORE UPDATE OF enabled,listen_addr,wg_port,dns,listen_raw,listen_direct,main_password ON public.qwdtt_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_combined_generation_qwdtt_users_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.qwdtt_users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_combined_generation_qwdtt_users_u BEFORE UPDATE OF user_id,enabled,password ON public.qwdtt_users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_combined_generation_mieru_settings_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.mieru_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_combined_generation_mieru_settings_u BEFORE UPDATE OF enabled,mtu,user_hint_is_mandatory ON public.mieru_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_combined_generation_mieru_instances_u BEFORE UPDATE OF listen,listen_port,transport,traffic_pattern_seed,traffic_pattern_unlock_all ON public.mieru_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_combined_generation_mieru_users_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.mieru_users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_combined_generation_mieru_users_u BEFORE UPDATE OF user_id,enabled,name,password ON public.mieru_users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE FUNCTION public.rwx_combined_profile_eligible(p_node uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE eligible boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_locks WHERE locktype='advisory' AND classid=1381455952::oid AND objid=1::oid AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_catalog.pg_backend_pid()) THEN RAISE EXCEPTION 'combined profile generation lock unavailable';END IF;
 SELECT EXISTS(SELECT FROM public.nodes n WHERE n.uuid=p_node AND NOT n.is_disabled AND n.active_config_profile_uuid IS NOT NULL AND n.active_plugin_uuid IS NULL AND cardinality(n.integration_uuids)=0
  AND EXISTS(SELECT FROM public.config_profile_inbounds_to_nodes a JOIN public.config_profile_inbounds b ON b.uuid=a.config_profile_inbound_uuid WHERE a.node_uuid=n.uuid AND b.profile_uuid=n.active_config_profile_uuid)
  AND NOT EXISTS(SELECT FROM public.config_profile_inbounds_to_nodes a JOIN public.config_profile_inbounds b ON b.uuid=a.config_profile_inbound_uuid WHERE a.node_uuid=n.uuid AND b.profile_uuid<>n.active_config_profile_uuid)
  AND (EXISTS(SELECT FROM public.qwdtt_settings q WHERE q.enabled AND n.uuid=ANY(q.node_uuids)) OR EXISTS(SELECT FROM public.mieru_instances mi CROSS JOIN public.mieru_settings ms WHERE mi.node_uuid=n.uuid AND ms.enabled))
  AND NOT EXISTS(SELECT FROM public.awg_instances a WHERE a.node_uuid=n.uuid)
  AND NOT EXISTS(SELECT FROM public.olcrtc_servers a WHERE a.node_uuid=n.uuid)
  AND NOT EXISTS(SELECT FROM public.anytls_instances a WHERE a.node_uuid=n.uuid)
  AND NOT EXISTS(SELECT FROM public.naive_instances a WHERE a.node_uuid=n.uuid)) INTO STRICT eligible;
 RETURN eligible;
END $$;
REVOKE ALL ON FUNCTION public.rwx_combined_profile_eligible(uuid) FROM PUBLIC;
