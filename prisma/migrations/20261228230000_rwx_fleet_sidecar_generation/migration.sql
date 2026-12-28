-- Separate all-family generation scope, no public grant or release activation.
-- Counters, presentation-only fields and client private keys do not alter assigned runtime.
CREATE TRIGGER rwx_fleet_awg_settings_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.awg_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_awg_settings_u BEFORE UPDATE OF enabled ON public.awg_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_awg_instances_u BEFORE UPDATE OF listen_port,listen,subnet,private_key,public_key,mtu,dns,keepalive,allowed_ips,endpoint,version,jc,jmin,jmax,s1,s2,s3,s4,h1,h2,h3,h4,i1,i2,i3,i4,i5,header_protection_key,content_padding_addition,rekey_after_time,rekey_timeout,reject_after_time,keepalive_timeout,max_handshake_attempts,random_trailers,disable_cookies ON public.awg_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_awg_peers_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.awg_peers FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_awg_peers_u BEFORE UPDATE OF instance_uuid,user_id,enabled,bound,public_key,preshared_key,address ON public.awg_peers FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_olcrtc_settings_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.olcrtc_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_olcrtc_settings_u BEFORE UPDATE OF enabled,default_transport,default_jitsi_instance,dns,max_session_duration ON public.olcrtc_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_olcrtc_servers_u BEFORE UPDATE OF enabled,provider,transport,room_id,auto_generate_room,jitsi_instance,auth_token,dns,max_session_duration,dtls_profile,stats_port,transport_options,debug ON public.olcrtc_servers FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_olcrtc_peers_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.olcrtc_peers FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_olcrtc_peers_u BEFORE UPDATE OF user_id,key,enabled ON public.olcrtc_peers FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_anytls_settings_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.anytls_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_anytls_settings_u BEFORE UPDATE OF enabled,padding_scheme,default_sni,default_alpn,default_insecure,default_certificate_pem,default_key_pem ON public.anytls_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_anytls_instances_u BEFORE UPDATE OF listen,listen_port,sni,alpn,insecure,cert_source,certificate_pem,key_pem,certificate_path,key_path,padding_scheme ON public.anytls_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_anytls_users_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.anytls_users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_anytls_users_u BEFORE UPDATE OF user_id,enabled,name,password ON public.anytls_users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_naive_settings_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.naive_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_naive_settings_u BEFORE UPDATE OF enabled,default_network,default_quic_congestion_control,default_sni,default_alpn,default_insecure,default_certificate_pem,default_key_pem ON public.naive_settings FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_naive_instances_u BEFORE UPDATE OF listen,listen_port,network,quic_congestion_control,sni,alpn,insecure,cert_source,certificate_pem,key_pem,certificate_path,key_path ON public.naive_instances FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_naive_users_iud BEFORE INSERT OR DELETE OR TRUNCATE ON public.naive_users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE TRIGGER rwx_fleet_naive_users_u BEFORE UPDATE OF user_id,enabled,name,password ON public.naive_users FOR EACH STATEMENT EXECUTE FUNCTION public.rwx_plain_profile_generation_write();
CREATE FUNCTION public.rwx_fleet_profile_eligible(p_node uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE eligible boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_locks WHERE locktype='advisory' AND classid=1381455952::oid AND objid=1::oid AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_catalog.pg_backend_pid()) THEN RAISE EXCEPTION 'fleet profile generation lock unavailable';END IF;
 SELECT EXISTS(SELECT FROM public.nodes n WHERE n.uuid=p_node AND NOT n.is_disabled AND n.active_config_profile_uuid IS NOT NULL AND n.active_plugin_uuid IS NULL AND cardinality(n.integration_uuids)=0
  AND EXISTS(SELECT FROM public.config_profile_inbounds_to_nodes a JOIN public.config_profile_inbounds b ON b.uuid=a.config_profile_inbound_uuid WHERE a.node_uuid=n.uuid AND b.profile_uuid=n.active_config_profile_uuid)
  AND NOT EXISTS(SELECT FROM public.config_profile_inbounds_to_nodes a JOIN public.config_profile_inbounds b ON b.uuid=a.config_profile_inbound_uuid WHERE a.node_uuid=n.uuid AND b.profile_uuid<>n.active_config_profile_uuid)
  AND (EXISTS(SELECT FROM public.qwdtt_settings q WHERE q.enabled AND n.uuid=ANY(q.node_uuids))
       OR EXISTS(SELECT FROM public.mieru_instances mi CROSS JOIN public.mieru_settings ms WHERE mi.node_uuid=n.uuid AND ms.enabled)
       OR EXISTS(SELECT FROM public.awg_instances ai CROSS JOIN public.awg_settings aws WHERE ai.node_uuid=n.uuid AND aws.enabled)
       OR EXISTS(SELECT FROM public.olcrtc_servers os CROSS JOIN public.olcrtc_settings ots WHERE os.node_uuid=n.uuid AND os.enabled AND ots.enabled)
       OR EXISTS(SELECT FROM public.anytls_instances ati CROSS JOIN public.anytls_settings ats WHERE ati.node_uuid=n.uuid AND ats.enabled)
       OR EXISTS(SELECT FROM public.naive_instances ni CROSS JOIN public.naive_settings ns WHERE ni.node_uuid=n.uuid AND ns.enabled))) INTO STRICT eligible;
 RETURN eligible;
END $$;
REVOKE ALL ON FUNCTION public.rwx_fleet_profile_eligible(uuid) FROM PUBLIC;
