-- cert_source=auto: the domain of the certificate node-X picked on the node
-- (from its last status). Used as the subscription-link SNI when the listener
-- SNI is empty and nodes are registered by IP.
ALTER TABLE "anytls_instances" ADD COLUMN "auto_cert_domain" TEXT NOT NULL DEFAULT '';
ALTER TABLE "naive_instances" ADD COLUMN "auto_cert_domain" TEXT NOT NULL DEFAULT '';
