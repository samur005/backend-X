-- Optional staged NEW-node scope; existing nodes untouched. No public grants.
BEGIN;
CREATE TABLE public.rwx_management_isolated_node (
 node_uuid uuid PRIMARY KEY REFERENCES public.nodes(uuid) ON DELETE RESTRICT,
 address text NOT NULL UNIQUE,
 server_pin text NOT NULL UNIQUE CHECK(server_pin ~ '^[0-9a-f]{64}$'),
 ca_pin text NOT NULL UNIQUE CHECK(ca_pin ~ '^[0-9a-f]{64}$'),
 client_pin text NOT NULL UNIQUE CHECK(client_pin ~ '^[0-9a-f]{64}$'),
 jwt_pin text NOT NULL UNIQUE CHECK(jwt_pin ~ '^[0-9a-f]{64}$'),
 scope_digest text NOT NULL UNIQUE CHECK(scope_digest ~ '^[0-9a-f]{64}$'),
 CHECK(server_pin<>ca_pin AND server_pin<>client_pin AND server_pin<>jwt_pin AND ca_pin<>client_pin AND ca_pin<>jwt_pin AND client_pin<>jwt_pin)
);
REVOKE ALL ON public.rwx_management_isolated_node FROM PUBLIC;
-- New inactive row with no profile, inbounds, host, user or route attachment.
-- Existing row conflict is never converted. All creation rolls back if
-- unique scope identity conflicts or metadata insert fails.
CREATE FUNCTION public.rwx_management_create_isolated_new(
 wanted uuid,wanted_name text,wanted_address text,wanted_server text,wanted_ca text,wanted_client text,wanted_jwt text,wanted_digest text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF wanted IS NULL OR wanted_name IS NULL OR length(wanted_name)<1 OR length(wanted_name)>128
 OR wanted_address IS NULL OR length(wanted_address)<1 OR length(wanted_address)>253
 OR wanted_server IS NULL OR wanted_ca IS NULL OR wanted_client IS NULL OR wanted_jwt IS NULL OR wanted_digest IS NULL THEN RETURN false;END IF;
 INSERT INTO public.nodes(uuid,name,address,port,proxy_url,is_connected,is_connecting,is_disabled,active_config_profile_uuid,updated_at)
 VALUES(wanted,wanted_name,wanted_address,2222,NULL,false,false,true,NULL,clock_timestamp())
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false;END IF;
 INSERT INTO public.rwx_management_isolated_node VALUES(wanted,wanted_address,wanted_server,wanted_ca,wanted_client,wanted_jwt,wanted_digest);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rwx_management_create_isolated_new(uuid,text,text,text,text,text,text,text) FROM PUBLIC;
-- No address/port reuse while scoped credentials are bound. Other ordinary
-- edits remain subject to current managed route checks. Existing nodes no-op.
CREATE FUNCTION public.rwx_management_isolated_address_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF (OLD.uuid IS DISTINCT FROM NEW.uuid OR OLD.address IS DISTINCT FROM NEW.address OR OLD.port IS DISTINCT FROM NEW.port)
 AND EXISTS(SELECT 1 FROM public.rwx_management_isolated_node WHERE node_uuid=OLD.uuid) THEN
 RAISE EXCEPTION 'Isolated node identity cannot be changed';
 END IF;
 RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_isolated_address_guard() FROM PUBLIC;
CREATE TRIGGER rwx_management_isolated_address_change BEFORE UPDATE OF uuid,address,port ON public.nodes
FOR EACH ROW EXECUTE FUNCTION public.rwx_management_isolated_address_guard();
CREATE FUNCTION public.rwx_management_isolated_scope_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Isolated node scope requires separate authorized retirement';
END $$;
REVOKE EXECUTE ON FUNCTION public.rwx_management_isolated_scope_immutable() FROM PUBLIC;
CREATE TRIGGER rwx_management_isolated_scope_no_mutation BEFORE UPDATE OR DELETE ON public.rwx_management_isolated_node
FOR EACH ROW EXECUTE FUNCTION public.rwx_management_isolated_scope_immutable();
COMMIT;
