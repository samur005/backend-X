-- AWG traffic per peer. A peer is one (user, instance) and an instance is one
-- node, so the counter baseline lives on the peer row: last_* is the node's
-- cumulative counter at the previous poll (NULL = not seen yet, count
-- nothing), reported_* is what the panel has charged to the user so far.
ALTER TABLE "awg_peers" ADD COLUMN "last_rx_bytes" BIGINT;
ALTER TABLE "awg_peers" ADD COLUMN "last_tx_bytes" BIGINT;
ALTER TABLE "awg_peers" ADD COLUMN "reported_rx_bytes" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "awg_peers" ADD COLUMN "reported_tx_bytes" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "awg_peers" ADD COLUMN "last_handshake_at" TIMESTAMP(3);
