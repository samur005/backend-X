# TrustTunnel in Remnawave X

This document is the contract for the TrustTunnel integration in the samur005 Remnawave X
forks (`backend-X`, `node-X`; `frontend-X` follows). Combined work stays under
**AGPL-3.0-only**, same as Remnawave X. The design follows the official
[TrustTunnel/TrustTunnel](https://github.com/TrustTunnel/TrustTunnel) documentation
(`CONFIGURATION.md`, `DEEP_LINK.md`, `PROTOCOL.md`, Apache-2.0). No LucX code is used.

The server is the **official `trusttunnel_endpoint` binary, v1.3.1**, downloaded from the
GitHub release and pinned by SHA-256 in the node-X Dockerfile (amd64 and aarch64), run
unmodified as its own process. We do not vendor TrustTunnel source.

## Architecture

```
  Client (trusttunnel:// link -> mihomo `trusttunnel` outbound, e.g. AntiBS2client;
          tt:// deep link -> official TrustTunnel apps / trusttunnel_client)
       |  HTTP/2 over TLS (TCP) and/or HTTP/3 (QUIC, UDP), default port 56013, never :443
       v
  official trusttunnel_endpoint on the node   (own sidecar, not sing-box)
       |  [forward_protocol] direct, allow_private_network_connections = false
       v
  node's default WAN

  Remnawave X Node agent  -- supervises the endpoint, writes vpn.toml / hosts.toml /
       ^                     credentials.toml, keeps a self-signed certificate
       |  StartXray internals.integrations.trusttunnel
       |  and POST /node/trusttunnel/sync  (no Xray restart)
       |
  Remnawave X Backend  -- settings, endpoints, users, links
```

Reserved Remnawave X sidecar ports: AnyTLS 56010/tcp, mieru 56011, naive 56012,
TrustTunnel **56013** (tcp and udp). Port 443 is refused by both the panel and the node.

## Egress and private networks

Egress is `direct` (the node's own source address). The endpoint's own
`allow_private_network_connections = false` refuses loopback and private destinations
(verified below with a loopback HTTP server: the request got `502`, the server saw nothing).

## Data model (backend-X)

- `trusttunnel_settings` (one row): `enabled`, `remark` (`TrustTunnel`),
  `default_listen_port` (56013), `default_protocols` (`both` | `http2` | `http3`),
  `ipv6_available` (vpn.toml `ipv6_available`, deep link `has_ipv6`).
- `trusttunnel_instances` (one per node): `listen`, `listen_port`, `protocols`
  (`''` = settings default), `hostname`, `cert_source` (`self-signed` | `pem` | `files`),
  `certificate_pem` / `key_pem`, `certificate_path` / `key_path`, `insecure`, `endpoint`.
- `trusttunnel_users`: per panel user `name` / `password` (HTTP Basic, so the name has no
  `:`; the default name is the panel username with `:` and spaces mapped to `_`),
  `enabled`, `granted_manually`.
- `hosts.is_trust_tunnel` and `internal_squads.include_trust_tunnel`, same pattern as the
  other sidecar protocols (a TrustTunnel host is bound to exactly one node; squad members
  get access automatically).

### Host name and certificate

The endpoint serves one TLS host name (hosts.toml `main_hosts`); links use it as SNI.
Effective host name: the instance `hostname`, else the first DNS-name address of a
TrustTunnel host bound to the node, else the endpoint override or node address if it is a
DNS name, else `trusttunnel.remnawave`.

- `self-signed` (default): node-X generates a certificate for the host name and keeps it
  until the host name changes. Links set `insecure=1` / deep link `skip_verification`.
- `pem`: certificate and key sent in the payload. `files`: absolute paths on the node
  (mount them into the container, e.g. `/etc/letsencrypt:/etc/letsencrypt:ro`).
  Both need an explicit `hostname` that the certificate covers.
- An `auto` certificate search (as for naive) is not implemented for TrustTunnel yet.

## Node contract

`internals.integrations.trusttunnel` and `POST /node/trusttunnel/sync`:

```json
{
  "enabled": true,
  "listen": "0.0.0.0",
  "listenPort": 56013,
  "hostname": "trusttunnel.remnawave",
  "protocols": "both",
  "users": [{ "name": "alice", "password": "..." }],
  "ipv6Available": true,
  "tls": {}
}
```

`tls` is `{}` (self-signed), `{ "certificate", "key" }` (PEM) or
`{ "certificatePath", "keyPath" }`. `GET /node/trusttunnel/status` returns
`running`, `pid`, `version`, `listenPort`, `protocols`, `hostname`, `users` (count),
`selfSigned`, `error`, `lastExit`, `logs`; never credentials or key material.
Credentials are read by the endpoint only at start, so a user change restarts it; an
unchanged sync keeps the same pid.

## Links

Per address and per protocol (h2 first, then h3):

- `trusttunnel://<user>:<pass>@<host>:<port>?sni=<hostname>[&insecure=1][&quic=1]#<remark>`
  — the format AntiBS2client parses (`LinkParser.parseTrustTunnel`) and maps to a mihomo
  `trusttunnel` outbound. User, password and remark are percent-encoded (`%20` for space,
  never `+`); IPv6 hosts are bracketed. With `protocols = both` the h3 link's remark gets
  a `-h3` suffix.
- `tt://?<base64url TLV>` — the official deep link, version 2 (tags: version, hostname,
  addresses, username, password, upstream_protocol, and when needed has_ipv6,
  skip_verification, name). Verified with the official `scripts/deeplink_to_config.py`.

## Subscriptions

- Regular subscription: `trusttunnel://` links are appended like the other sidecar links
  (base64 list, or a `trusttunnel: { links }` block in JSON / YAML templates). `tt://` is
  not put in subscriptions.
- Public JSON: `GET /api/sub/<shortUuid>/trusttunnel` →
  `{ "remark": "...", "profiles": [{ "remark", "server", "port", "protocol", "uri", "deepLink" }] }`,
  404 when the user has no TrustTunnel access.

## Panel API

`/api/trusttunnel`: `GET` / `PATCH` settings, `GET|PUT /instances`,
`DELETE /instances/:nodeUuid`, `GET|PUT /users`, `DELETE /users/:userId`,
`GET /users/:userId/link` (both link forms), `POST /restart`, `GET /subscription` (admin
preview, passwords masked), `GET /nodes/status`. Errors `A305`–`A312`, host errors
`A044K` / `A044L`.

## Verification

- `bun run test:trusttunnel`: validation (443 refused, `:` in names refused, protocols,
  certificate sources, host name), payload, `trusttunnel://` rendering and a round trip
  through the AntiBS2client parsing rules, `tt://` TLV encoding.
- Box-only end to end, no VPS (2026-12-03): payload and links generated by this module;
  node-X's supervisor wrote the config and started the **official endpoint 1.3.1**
  (self-signed, TCP and UDP on 56013; a second identical sync kept the same pid).
  - mihomo v1.19.34 configured from the generated `trusttunnel://` links the way
    AntiBS2client maps them: HTTPS to `1.1.1.1` worked over h2 (TCP) and h3 (QUIC, UDP
    only); a loopback destination was refused (`502`, the loopback server got no request);
    a wrong password failed.
  - Official `trusttunnel_client` v1.3.0 configured from the generated `tt://` links via
    the official `deeplink_to_config.py`, SOCKS listener: HTTPS to `1.1.1.1` worked over
    http2 and http3.
- Not verified: a publicly trusted certificate, AntiBS2client itself on a device, the
  official mobile apps.

## Merge order

backend-X `#20` → `#18` → `#21` → `#22` (naive) → this PR (stacked on `#22`).
node-X `#6` → `#7` (mieru) → the node-X TrustTunnel PR (based on `#7`).
frontend-X: TrustTunnel screens are a follow-up.
