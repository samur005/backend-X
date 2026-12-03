-- TrustTunnel settings, one endpoint per node, and per-user credentials.
-- Users share one endpoint on each node (same model as AnyTLS / mieru users).
-- The endpoint is the official TrustTunnel/TrustTunnel trusttunnel_endpoint
-- binary (Apache-2.0), run by node-X as its own sidecar.

-- CreateTable
CREATE TABLE "trusttunnel_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT NOT NULL DEFAULT 'TrustTunnel',
    "default_listen_port" INTEGER NOT NULL DEFAULT 56013,
    "default_protocols" TEXT NOT NULL DEFAULT 'both',
    "ipv6_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trusttunnel_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trusttunnel_instances" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "node_uuid" UUID NOT NULL,
    "listen" TEXT NOT NULL DEFAULT '0.0.0.0',
    "listen_port" INTEGER NOT NULL DEFAULT 56013,
    "protocols" TEXT NOT NULL DEFAULT '',
    "hostname" TEXT NOT NULL DEFAULT '',
    "cert_source" TEXT NOT NULL DEFAULT 'self-signed',
    "certificate_pem" TEXT NOT NULL DEFAULT '',
    "key_pem" TEXT NOT NULL DEFAULT '',
    "certificate_path" TEXT NOT NULL DEFAULT '',
    "key_path" TEXT NOT NULL DEFAULT '',
    "insecure" BOOLEAN NOT NULL DEFAULT false,
    "endpoint" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trusttunnel_instances_pkey" PRIMARY KEY ("uuid")
);

-- CreateTable
CREATE TABLE "trusttunnel_users" (
    "user_id" BIGINT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "granted_manually" BOOLEAN NOT NULL DEFAULT true,
    "name" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trusttunnel_users_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "trusttunnel_instances_node_uuid_key" ON "trusttunnel_instances"("node_uuid");

-- CreateIndex
CREATE UNIQUE INDEX "trusttunnel_users_name_key" ON "trusttunnel_users"("name");

-- AddForeignKey
ALTER TABLE "trusttunnel_instances" ADD CONSTRAINT "trusttunnel_instances_node_uuid_fkey" FOREIGN KEY ("node_uuid") REFERENCES "nodes"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trusttunnel_users" ADD CONSTRAINT "trusttunnel_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
