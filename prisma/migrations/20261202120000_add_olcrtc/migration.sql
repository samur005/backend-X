-- olcRTC (Remnawave X). Additive only: new tables plus hosts.is_olcrtc.

-- CreateTable
CREATE TABLE "olcrtc_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT NOT NULL DEFAULT 'olcRTC',
    "default_provider" TEXT NOT NULL DEFAULT 'jitsi',
    "default_transport" TEXT NOT NULL DEFAULT '',
    "auto_generate_rooms" BOOLEAN NOT NULL DEFAULT true,
    "default_jitsi_instance" TEXT NOT NULL DEFAULT 'meet.egovm.ru',
    "dns" TEXT NOT NULL DEFAULT '8.8.8.8:53',
    "max_session_duration" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "olcrtc_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "olcrtc_servers" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "node_uuid" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "provider" TEXT NOT NULL DEFAULT 'jitsi',
    "transport" TEXT NOT NULL DEFAULT '',
    "room_id" TEXT NOT NULL DEFAULT '',
    "auto_generate_room" BOOLEAN NOT NULL DEFAULT true,
    "jitsi_instance" TEXT NOT NULL DEFAULT '',
    "auth_token" TEXT NOT NULL DEFAULT '',
    "dns" TEXT NOT NULL DEFAULT '',
    "max_session_duration" TEXT NOT NULL DEFAULT '',
    "dtls_profile" TEXT NOT NULL DEFAULT '',
    "stats_port" INTEGER NOT NULL DEFAULT 18970,
    "transport_options" JSONB NOT NULL DEFAULT '{}',
    "debug" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "olcrtc_servers_pkey" PRIMARY KEY ("uuid")
);

-- CreateTable
CREATE TABLE "olcrtc_peers" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" BIGINT NOT NULL,
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "olcrtc_peers_pkey" PRIMARY KEY ("uuid")
);

-- CreateTable
CREATE TABLE "olcrtc_user_node_traffic" (
    "user_id" BIGINT NOT NULL,
    "node_id" BIGINT NOT NULL,
    "last_rx_bytes" BIGINT,
    "last_tx_bytes" BIGINT,
    "reported_rx_bytes" BIGINT NOT NULL DEFAULT 0,
    "reported_tx_bytes" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "olcrtc_user_node_traffic_pkey" PRIMARY KEY ("user_id","node_id")
);

-- AlterTable
ALTER TABLE "hosts" ADD COLUMN "is_olcrtc" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "olcrtc_servers_node_uuid_key" ON "olcrtc_servers"("node_uuid");

-- CreateIndex
CREATE UNIQUE INDEX "olcrtc_peers_user_id_key" ON "olcrtc_peers"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "olcrtc_peers_key_key" ON "olcrtc_peers"("key");

-- AddForeignKey
ALTER TABLE "olcrtc_servers" ADD CONSTRAINT "olcrtc_servers_node_uuid_fkey" FOREIGN KEY ("node_uuid") REFERENCES "nodes"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "olcrtc_peers" ADD CONSTRAINT "olcrtc_peers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "olcrtc_user_node_traffic" ADD CONSTRAINT "olcrtc_user_node_traffic_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "olcrtc_user_node_traffic" ADD CONSTRAINT "olcrtc_user_node_traffic_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
