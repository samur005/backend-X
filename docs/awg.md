# AWG in Remnawave X (Phases 1–3)

This document is the contract for the AmneziaWG integration in the samur005
Remnawave X forks (`backend-X`, `node-X`). Combined work stays under
**AGPL-3.0-only**, same as Remnawave X. Logic is ported from
[samur005/3s-ui](https://github.com/samur005/3s-ui) (`wgserver`, GPL-3.0),
not from LucX (`internal/lucx/*`, PolyForm Noncommercial — do not copy).

AWG follows qWDTT's layout: one settings row, a per-node integration
pushed through `StartXray` and a live sync route, an `include_awg` squad flag,
an `is_awg` host type, auto (squad) plus manual user access, and output
attached to the normal subscription.

- Phase 1: data model and node contract.
- Phase 2 (`node-X`): Go sidecar on `amneziawg-go` (MIT), with a supervisor and routes.
- Phase 3 (this repo): panel module, node sync, traffic and subscription output.
- Phase 4: frontend-X UI, installer and ufw `51820/udp`.

## Data model

Additive Prisma migrations only (no DROP, no volume wipes):

1. `20261201120000_add_awg` — tables `awg_settings`, `awg_instances`, `awg_peers`
2. `20261201120100_add_awg_to_internal_squads` — `internal_squads.include_awg`
   boolean not null default false
3. `20261201120200_add_awg_hosts` — `hosts.is_awg` boolean not null default false
4. `20261201120300_add_awg_peer_traffic` — `awg_peers` traffic baseline:
   `last_rx_bytes` / `last_tx_bytes` (NULL = not seen yet),
   `reported_rx_bytes` / `reported_tx_bytes`, `last_handshake_at`

All four sort after `20261130210000_qwdtt_per_node_traffic` from main.

| Entity                        | Purpose                                                                                                                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `awg_settings`                | One row, like `qwdtt_settings`: enabled, remark, default version 2.0, DNS, keepalive, AllowedIPs, MTU 0 = auto                                                                                                                              |
| `awg_instances`               | One server per node in v1: listen port (default 51820), subnet (`10.8.N.0/24`, prefix 16–29, first address is the server), keys, version, 3s-ui obfuscation fields                                                                          |
| `awg_peers`                   | Per-user peer on an instance: private/public/preshared keys and IPv4 from the subnet. Detach sets `bound=false` and keeps the row; deleting the user deletes the peer. `granted_manually` keeps a manual grant when the user leaves a squad |
| `hosts.is_awg`                | Subscription face (remark, public endpoint, bound to one node). Not an Xray inbound profile                                                                                                                                                 |
| `internal_squads.include_awg` | Like `include_qwdtt`                                                                                                                                                                                                                        |

Client private keys must not live in host options that the browser gets on
every form save. They stay on `awg_peers` and are used only for `vpn://` and
`.conf`. The node sees the server private key and peer
public keys, plus PSK and the address `/32`.

Generate / Validate of junk parameters follow
`3s-ui/wgserver/version.go`, including `S1+56 != S2`. The server supports
versions `1.0`, `1.5`, `2.0`, `2.5`, `3.0` and `3.1`. The default is `2.0`
(per-instance, plus the global default in `awg_settings`). Production should
stay on 2.0 until AntiBS2client confirms 3.0/3.1 fields.

## Node contract

AWG sits beside qWDTT in `StartXray` `internals.integrations.awg`. On the node,
a missing `awg` key means disabled. Sync without an Xray restart uses the same
payload as `POST /node/awg/sync`.

```jsonc
{
  "enabled": true,
  "instance": {
    "listenPort": 51820,
    "listen": "::",
    "privateKey": "…",
    "address": "10.8.1.1/24",
    "mtu": 0,
    "version": "2.0",
    "obfuscation": { "jc": 4, "jmin": 40, "jmax": 70, "s1": 0, "s2": 0, "h1": "…", "…": "…" },
  },
  "peers": [{ "publicKey": "…", "presharedKey": "…", "address": "10.8.1.2" }],
}
```

- `obfuscation` is a nested object. Before this fix, the Go sidecar read the
  fields flat and quietly dropped them. A `node-x` image without the fix must
  not run AWG.
- Empty or zero obfuscation fields are left out. `listen` is informational,
  and the sidecar binds on all addresses.
- The payload carries only live peers: bound, enabled, and the user is ACTIVE.
  Client private keys are never sent.
- `GET /node/awg/status` returns supported, enabled, running, iface, peers,
  online and egress.
- `GET /node/awg/traffic` returns cumulative per-peer
  `{publicKey, rxBytes, txBytes, lastHandshake}`. It returns `[]` while the
  sidecar is stopped.

Typed copies live in:

- `backend-X/src/common/axios/awg-node.contract.ts`
- `node-X/libs/contract/commands/awg` (`SyncAwgCommand`, `GetAwgStatusCommand`, `GetAwgTrafficCommand`)

Egress is sidecar NAT, not Xray, same decision as qWDTT.

## Panel API (`/api/awg`, ADMIN)

| Method | Route                   | Purpose                                                                                                                                                                                   |
| ------ | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`                     | Settings, status, instances and supported versions                                                                                                                                        |
| PATCH  | `/`                     | Settings. Disabling stops every sidecar                                                                                                                                                   |
| GET    | `/instances`            | Servers per node. Never includes the private key                                                                                                                                          |
| PUT    | `/instances`            | Create or update a node's server. Fills port 51820, a free `10.8.N.0/24` and the version. Generates keys and obfuscation. Rejects overlapping subnets. A subnet change re-addresses peers |
| DELETE | `/instances/:nodeUuid`  | Remove the server and its peers, and stop the sidecar                                                                                                                                     |
| POST   | `/obfuscation/generate` | Fresh junk parameters for a version (3s-ui `Generate`)                                                                                                                                    |
| GET    | `/users`                | Access per user, with a peer per node                                                                                                                                                     |
| PUT    | `/users`                | Manual grant (`grantedManually`), `enabled`, `rotateKeys`                                                                                                                                 |
| DELETE | `/users/:id`            | Remove the user's AWG access and peers                                                                                                                                                    |
| GET    | `/users/:id/link`       | `vpn://` links plus `.conf` files for that user                                                                                                                                           |
| POST   | `/restart`              | Re-sync every node and return statuses                                                                                                                                                    |
| GET    | `/nodes/status`         | Status per node                                                                                                                                                                           |
| GET    | `/subscription`         | Admin preview with keys masked                                                                                                                                                            |

Error codes run from A266 to A272. `AWG_INVALID_CONFIG` (A271) carries the
validation message.

## Access

- A user in any `include_awg` squad gets one peer per instance, with
  `grantedManually=false`. Peers are created when a squad changes, when an
  instance is created, or on the first subscription fetch.
- Leaving the squads detaches the peer: `bound=false` takes it off the node,
  but the keys and address stay, so rejoining restores the same config.
- A manual grant survives squad changes and extends to new instances.
- Users who are disabled, limited or expired drop off the node. The scheduler
  task `AwgTask` (every minute) re-syncs any node whose payload fingerprint
  changed, then collects traffic.

## Traffic

Per peer (user × node), like qWDTT. The scheduler subtracts the last
cumulative counter; the first sighting only sets a baseline, and a counter
reset after a sidecar restart is charged from zero. It adds `rx` (upload)
plus `tx` (download) to the user's used traffic and to
`nodes_user_usage_history`.

## Subscription output

- In the normal subscription (base64, JSON or YAML), AWG `vpn://` links are
  attached after Xray and qWDTT, like `attachQwdttToRenderedSubscription`.
- `GET /api/sub/:shortUuid/awg` returns the JSON document `{remark, profiles:[{name, endpoint, vpn, conf, …}]}`.
- `GET /api/sub/:shortUuid/awg/:hostUuid/conf` serves a `.conf` file as a
  `text/plain` attachment with `Cache-Control: no-store`.
- `vpn://` is the AmneziaVPN format, the same as 3s-ui `VpnURI`:
  `base64url(be32 len ‖ zlib(json))`, with `defaultContainer: amnezia-awg`
  and `awg.last_config` holding the interface and peer. `protocol_version`
  is 1 for 1.0, 1.5 or 2.0, otherwise it is the major version. The fixtures
  were cross-checked against 3s-ui `DecodeVpnURI` and the node-X sidecar
  validator.
- Profiles: one per `is_awg` host bound to a node with an instance and
  visible to the user's squads. The raw-node fallback (one profile per
  instance) runs only when no `is_awg` host exists at all. If hosts are
  configured but disabled, hidden or outside the user's squads, the user
  gets no AWG profile rather than a node address. The endpoint comes from
  the host address and port, then the instance `endpoint`, then the node
  address, and a private node address is never used.
- Profile name (`.conf` comment, `vpn://` `description`, JSON
  `profiles[].name`): the host's `remark`, same as regular and qWDTT hosts.
  If that is empty or there is no `is_awg` host yet, the name falls back to
  the node name, then the global AWG settings remark (`AmneziaWG` by
  default). It is not composed as `AmneziaWG <node> · <address>`.
