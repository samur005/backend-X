-- Staged migration following managed route, lifecycle and offline bootstrap.
-- Trigger functions are never intended as public routines. Owners retain
-- their required privileges. Existing trigger invocation remains intact.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.rwx_management_route_changed() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rwx_management_lifecycle_changed() FROM PUBLIC;
COMMIT;
