-- qWDTT traffic baselines per (user, node). IF NOT EXISTS keeps this safe on
-- panels where the table was created by hand during the hotfix.
CREATE TABLE IF NOT EXISTS "qwdtt_user_node_traffic" (
    "user_id" BIGINT NOT NULL,
    "node_id" BIGINT NOT NULL,
    "up_bytes" BIGINT NOT NULL DEFAULT 0,
    "down_bytes" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qwdtt_user_node_traffic_pkey" PRIMARY KEY ("user_id","node_id")
);

DO $$ BEGIN
    ALTER TABLE "qwdtt_user_node_traffic" ADD CONSTRAINT "qwdtt_user_node_traffic_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "qwdtt_user_node_traffic" ADD CONSTRAINT "qwdtt_user_node_traffic_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
