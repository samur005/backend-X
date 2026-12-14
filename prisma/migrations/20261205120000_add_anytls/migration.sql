-- AnyTLS settings, one inbound per node, and per-user passwords.
-- Users share one inbound on each node (same model as qWDTT passwords,
-- not AWG peers). The inbound is served later by the shared sing-box
-- sidecar on node-X; mieru and naive will be extra inbounds in that
-- same process, not new tables here.

-- CreateTable
CREATE TABLE "anytls_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT NOT NULL DEFAULT 'AnyTLS',
    "default_listen_port" INTEGER NOT NULL DEFAULT 56010,
    "padding_scheme" TEXT NOT NULL DEFAULT E'stop=8\n0=30-30\n1=100-400\n2=400-500,c,500-1000,c,500-1000,c,500-1000,c,500-1000\n3=9-9,500-1000\n4=500-1000\n5=500-1000\n6=500-1000\n7=500-1000',
    "default_sni" TEXT NOT NULL DEFAULT '',
    "default_alpn" TEXT NOT NULL DEFAULT 'h2,http/1.1',
    "default_insecure" BOOLEAN NOT NULL DEFAULT false,
    "default_certificate_pem" TEXT NOT NULL DEFAULT '',
    "default_key_pem" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anytls_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "anytls_instances" (
    "uuid" UUID NOT NULL DEFAULT gen_random_uuid(),
    "node_uuid" UUID NOT NULL,
    "listen" TEXT NOT NULL DEFAULT '0.0.0.0',
    "listen_port" INTEGER NOT NULL DEFAULT 56010,
    "sni" TEXT NOT NULL DEFAULT '',
    "alpn" TEXT NOT NULL DEFAULT 'h2,http/1.1',
    "insecure" BOOLEAN NOT NULL DEFAULT false,
    "cert_source" TEXT NOT NULL DEFAULT 'self-signed',
    "certificate_pem" TEXT NOT NULL DEFAULT '',
    "key_pem" TEXT NOT NULL DEFAULT '',
    "certificate_path" TEXT NOT NULL DEFAULT '',
    "key_path" TEXT NOT NULL DEFAULT '',
    "padding_scheme" TEXT NOT NULL DEFAULT '',
    "endpoint" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anytls_instances_pkey" PRIMARY KEY ("uuid")
);

-- CreateTable
CREATE TABLE "anytls_users" (
    "user_id" BIGINT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "granted_manually" BOOLEAN NOT NULL DEFAULT true,
    "name" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anytls_users_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "anytls_instances_node_uuid_key" ON "anytls_instances"("node_uuid");

-- CreateIndex
CREATE UNIQUE INDEX "anytls_users_name_key" ON "anytls_users"("name");

-- AddForeignKey
ALTER TABLE "anytls_instances" ADD CONSTRAINT "anytls_instances_node_uuid_fkey" FOREIGN KEY ("node_uuid") REFERENCES "nodes"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anytls_users" ADD CONSTRAINT "anytls_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
