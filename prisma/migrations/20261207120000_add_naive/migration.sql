-- naive settings, one inbound per node, and per-user credentials.
-- naive is the second inbound of the official sing-box sidecar on node-X
-- (the same process as AnyTLS). Users share one inbound on each node.

-- CreateTable
CREATE TABLE "naive_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT NOT NULL DEFAULT 'naive',
    "default_listen_port" INTEGER NOT NULL DEFAULT 56012,
    "default_network" TEXT NOT NULL DEFAULT 'both',
    "default_quic_congestion_control" TEXT NOT NULL DEFAULT '',
    "default_sni" TEXT NOT NULL DEFAULT '',
    "default_alpn" TEXT NOT NULL DEFAULT '',
    "default_insecure" BOOLEAN NOT NULL DEFAULT false,
    "default_certificate_pem" TEXT NOT NULL DEFAULT '',
    "default_key_pem" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "naive_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "naive_instances" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "node_uuid" UUID NOT NULL,
    "listen" TEXT NOT NULL DEFAULT '0.0.0.0',
    "listen_port" INTEGER NOT NULL DEFAULT 56012,
    "network" TEXT NOT NULL DEFAULT '',
    "quic_congestion_control" TEXT NOT NULL DEFAULT '',
    "sni" TEXT NOT NULL DEFAULT '',
    "alpn" TEXT NOT NULL DEFAULT '',
    "insecure" BOOLEAN NOT NULL DEFAULT false,
    "cert_source" TEXT NOT NULL DEFAULT 'self-signed',
    "certificate_pem" TEXT NOT NULL DEFAULT '',
    "key_pem" TEXT NOT NULL DEFAULT '',
    "certificate_path" TEXT NOT NULL DEFAULT '',
    "key_path" TEXT NOT NULL DEFAULT '',
    "endpoint" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "naive_instances_pkey" PRIMARY KEY ("uuid")
);

-- CreateTable
CREATE TABLE "naive_users" (
    "user_id" BIGINT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "granted_manually" BOOLEAN NOT NULL DEFAULT true,
    "name" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "naive_users_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "naive_instances_node_uuid_key" ON "naive_instances"("node_uuid");

-- CreateIndex
CREATE UNIQUE INDEX "naive_users_name_key" ON "naive_users"("name");

-- AddForeignKey
ALTER TABLE "naive_instances" ADD CONSTRAINT "naive_instances_node_uuid_fkey" FOREIGN KEY ("node_uuid") REFERENCES "nodes"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naive_users" ADD CONSTRAINT "naive_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
