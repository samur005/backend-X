# mieru in Remnawave X

This document is the contract for the mieru integration in the samur005 Remnawave X forks
(`backend-X`, `node-X`; `frontend-X` follows). Combined work stays under **AGPL-3.0-only**,
same as Remnawave X. Logic is ported from [samur005/3s-ui](https://github.com/samur005/3s-ui)
(`core/protocol/mieru/`, `util/genLink.go` `mieruLink`, GPL-3.0), not from LucX
(`internal/lucx/*`, PolyForm Noncommercial — do not copy).

mieru is served by the **official** [enfein/mieru](https://github.com/enfein/mieru) server
binary `mita` (GPL-3.0), run unmodified by node-X as its own sidecar process. Official
sing-box v1.14.7 has no mieru inbound (3s-ui only gets one by compiling mieru into its own
sing-box build), so mieru is **not** an inbound of the AnyTLS sing-box sidecar. We do not
vendor mieru source.

Pinned sidecar release: **mita v3.40.0** (2026-11-23), `linux_amd64` / `linux_arm64`
tarballs checked against the upstream `.sha256.txt` values in `node-X/docker/Dockerfile`.

## Architecture

```
  Client (mierus:// link: mieru, NekoBox, Clash.Meta/mihomo, ...)
       |  mieru over TCP or UDP  (default port 56011, never :443)
       v
  official mita sidecar on the node
       |  egress DIRECT (no egress proxies, no rules)
       v
  node's default WAN  (no Xray, no TUN, no MASQUERADE, no extra capabilities)

  Remnawave X Node agent  -- supervises mita, writes server.json
       ^
       |  StartXray internals.integrations.mieru
       |  and POST /node/mieru/sync  (no Xray restart)
       |
  Remnawave X Backend  -- settings, listeners, users, mierus:// links
```

Users get no `allowPrivateIP` / `allowLoopbackIP`, so a client cannot reach the node's
loopback or private networks through mita.

## Port and transport

Default listen port: **56011**, one port binding per node, transport **TCP** (default) or
**UDP**. Port 443 is refused by both the panel and the node. A port already taken on the
node fails the sync with `TCP port N is already in use` / `UDP port N is already in use`
(mita itself only logs a bind failure and keeps running, so node-X probes the port first
and then waits for `mita status` to report `RUNNING`).

Reserved Remnawave X sidecar ports: AnyTLS 56010/tcp, mieru 56011, naive 56012.

## Data model (backend-X)

| Table                            | Purpose                                                                                                                                                                                                                     |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mieru_settings` (one row)       | `enabled`, `remark`, `default_listen_port` (56011), `default_transport` (`TCP`), `multiplexing` (client-side level for links, `''` = client default), `mtu` (NULL = mita default, else 1280–1500), `user_hint_is_mandatory` |
| `mieru_instances` (one per node) | `listen`, `listen_port`, `transport`, `traffic_pattern_seed` (NULL = none), `traffic_pattern_unlock_all`, `endpoint` (public address override)                                                                              |
| `mieru_users`                    | per panel user: `name` (panel username, ≤64 bytes), `password` (≤64 bytes), `enabled`, `granted_manually`                                                                                                                   |
| `hosts.is_mieru`                 | host is the subscription face of the mieru listener on its single bound node                                                                                                                                                |
| `internal_squads.include_mieru`  | squad members get mieru access automatically (auto-granted rows are disabled again when they leave)                                                                                                                         |

A host is exactly one of qWDTT / AWG / olcRTC / AnyTLS / mieru, must be bound to exactly
one node, and must use a public address (`A044C`, `A044G`, `A044H`).

A new listener gets a random 32-bit traffic-pattern seed. mita and every link share it;
`trafficPatternSeed: null` clears it.

## Node contract

`internals.integrations.mieru` on StartXray, and `POST /node/mieru/sync`:

```json
{
  "enabled": true,
  "listen": "0.0.0.0",
  "listenPort": 56011,
  "transport": "TCP",
  "users": [{ "name": "alice", "password": "..." }],
  "mtu": 1400,
  "userHintIsMandatory": false,
  "trafficPattern": { "seed": 42, "unlockAll": false }
}
```

`mtu`, `userHintIsMandatory` and `trafficPattern` are optional. A node with no mieru
listener gets no `mieru` key and stops mita. `GET /node/mieru/status` returns process,
version, port, transport, user count, last error and recent logs.

## Links

`mierus://` exactly as 3s-ui `mieruLink` prints it (Go `url.URL.String()`):

```
mierus://<name>:<password>@<host>?[multiplexing=<level>&]port=<port>&profile=<remark|mieru>&protocol=<TCP|UDP>[&traffic-pattern=<base64>]#<remark>
```

- userinfo escaped like `url.UserPassword`, query keys sorted and `QueryEscape`d like
  `url.Values.Encode`, fragment escaped like Go's fragment encoding;
- the port lives in the query next to its transport, not in the authority;
- the profile name is the host remark, or `mieru` when the remark is empty;
- an IPv6 literal is bracketed (3s-ui `HostForURI`);
- `traffic-pattern` is the base64 protobuf `TrafficPattern{seed, unlockAll}`, the same
  encoding mieru's own `ClientProfileToURL` uses;
- no name or password → no link.

Tests (`bun run test:mieru`) compare against links printed by Go from the 3s-ui
construction and parsed back by mieru v3.40.0 `appctl.URLToClientProfile`. During
development a generated link was also fed to the official `mieru` v3.40.0 client against
`mita` v3.40.0 started from the node-X config: traffic to the internet passed, and a
loopback destination was refused.

Link server: the host address, then the listener `endpoint`, then the node address;
private/local addresses are skipped. With no mieru hosts at all, every enabled listener
yields a link (remark = node name).

## Subscriptions

- Regular subscription: mieru links are appended like AnyTLS links (base64 list, or a
  `mieru: { links }` block in JSON / YAML templates).
- Public JSON: `GET /api/sub/<shortUuid>/mieru` →
  `{ "remark": "...", "profiles": [{ "remark", "server", "port", "uri" }] }`, 404 when the
  user has no mieru access.

## Panel API

`/api/mieru`: `GET` / `PATCH` settings, `GET|PUT /instances`, `DELETE /instances/:nodeUuid`,
`GET|PUT /users`, `DELETE /users/:userId`, `GET /users/:userId/link`, `POST /restart`,
`GET /subscription` (admin preview, passwords masked), `GET /nodes/status`.
Errors `A289`–`A296`.
