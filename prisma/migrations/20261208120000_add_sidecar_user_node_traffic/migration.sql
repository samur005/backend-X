-- Per-user AnyTLS / naive / mieru traffic baselines (Remnawave X). Additive only.

-- CreateTable
CREATE TABLE "sidecar_user_node_traffic" (
    "protocol" TEXT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "node_id" BIGINT NOT NULL,
    "last_up_bytes" BIGINT,
    "last_down_bytes" BIGINT,
    "reported_up_bytes" BIGINT NOT NULL DEFAULT 0,
    "reported_down_bytes" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sidecar_user_node_traffic_pkey" PRIMARY KEY ("protocol","user_id","node_id")
);

-- CreateIndex
CREATE INDEX "sidecar_user_node_traffic_node_id_protocol_idx" ON "sidecar_user_node_traffic"("node_id", "protocol");

-- AddForeignKey
ALTER TABLE "sidecar_user_node_traffic" ADD CONSTRAINT "sidecar_user_node_traffic_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sidecar_user_node_traffic" ADD CONSTRAINT "sidecar_user_node_traffic_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
