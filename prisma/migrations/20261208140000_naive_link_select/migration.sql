-- naive: choose which subscription links to emit.
-- default_link_select 'all' + default_include_legacy_link true = current output
-- (legacy http2://, naive+https -h2, naive+quic -h3, filtered by the network).
-- Instance columns '' = inherit the settings default.

ALTER TABLE "naive_settings"
    ADD COLUMN "default_link_select" TEXT NOT NULL DEFAULT 'all',
    ADD COLUMN "default_include_legacy_link" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "naive_instances"
    ADD COLUMN "link_select" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "include_legacy_link" TEXT NOT NULL DEFAULT '';
