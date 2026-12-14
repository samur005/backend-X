-- mieru settings, one listener per node, and per-user credentials.
-- Users share one listener on each node (same model as AnyTLS users).
-- The listener is the official enfein/mieru mita binary, run by node-X as
-- its own sidecar (official sing-box has no mieru inbound).

-- CreateTable
CREATE TABLE "mieru_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT NOT NULL DEFAULT 'mieru',
    "default_listen_port" INTEGER NOT NULL DEFAULT 56011,
    "default_transport" TEXT NOT NULL DEFAULT 'TCP',
    "multiplexing" TEXT NOT NULL DEFAULT '',
    "mtu" INTEGER,
    "user_hint_is_mandatory" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mieru_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mieru_instances" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "node_uuid" UUID NOT NULL,
    "listen" TEXT NOT NULL DEFAULT '0.0.0.0',
    "listen_port" INTEGER NOT NULL DEFAULT 56011,
    "transport" TEXT NOT NULL DEFAULT 'TCP',
    "traffic_pattern_seed" INTEGER,
    "traffic_pattern_unlock_all" BOOLEAN NOT NULL DEFAULT false,
    "endpoint" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mieru_instances_pkey" PRIMARY KEY ("uuid")
);

-- CreateTable
CREATE TABLE "mieru_users" (
    "user_id" BIGINT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "granted_manually" BOOLEAN NOT NULL DEFAULT true,
    "name" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mieru_users_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mieru_instances_node_uuid_key" ON "mieru_instances"("node_uuid");

-- CreateIndex
CREATE UNIQUE INDEX "mieru_users_name_key" ON "mieru_users"("name");

-- AddForeignKey
ALTER TABLE "mieru_instances" ADD CONSTRAINT "mieru_instances_node_uuid_fkey" FOREIGN KEY ("node_uuid") REFERENCES "nodes"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mieru_users" ADD CONSTRAINT "mieru_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
