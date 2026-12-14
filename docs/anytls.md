# AnyTLS in Remnawave X

This document is the contract for the AnyTLS integration in the samur005 Remnawave X forks
(`backend-X`, `frontend-X`, `node-X`). Combined work stays under **AGPL-3.0-only**, same
as Remnawave X. Logic is ported from [samur005/3s-ui](https://github.com/samur005/3s-ui)
(`core/protocol/anytls/`, `util/genLink.go`, GPL-3.0), not from LucX (`internal/lucx/*`,
PolyForm Noncommercial — do not copy).

AnyTLS is served by the official [sing-box](https://github.com/SagerNet/sing-box) binary
(GPL-3.0-or-later, additional name restriction: a derivative may not use the name
"sing-box"). Remnawave X runs that binary as a **separate sidecar process**. The
integration is called "Remnawave X sing-box integration"; the executable on disk stays
`sing-box`. We do not vendor sing-box source as if it were our core, and we do not ship
[anytls-go](https://github.com/anytls/anytls-go) (no LICENSE file). The inbound is
generated as a sing-box `anytls` inbound.

Pinned sidecar release: **sing-box v1.14.7** (stable, 2026-12-01). Recorded again in
`node-X` (`SINGBOX_VERSION`).

Images (never `remnawave/*`):

- `ghcr.io/samur005/backend-x:<upstream>-x.<n>`
- `ghcr.io/samur005/node-x:<upstream>-x.<n>`

## Architecture

```
  Client (anytls:// subscription)
       |  TLS over TCP  (default port 56010, never :443)
       v
  official sing-box sidecar on the node
       |  anytls inbound  -->  direct outbound
       v
  node's default WAN  (no Xray, no TUN, no MASQUERADE)

  Remnawave X Node agent  -- supervises sing-box, writes config.json
       ^
       |  StartXray internals.integrations.singbox
       |  and POST /node/singbox/sync  (no Xray restart)
       |
  Remnawave X Backend  -- settings, instances, users, anytls:// links
```

AnyTLS is a **second proxy core**, not a TUN VPN like AWG and not an Xray inbound.
Existing Xray/VLESS/SS/Trojan/qWDTT/AWG/olcRTC paths are untouched.

## Traffic routing (v1 egress)

Client sessions terminate on sing-box. The sidecar's default outbound is `direct`, so
connections leave the node with the node's own source address. Traffic does **not**
enter Xray. There is no TUN device and no iptables `MASQUERADE`, so the node container
does **not** need extra `NET_ADMIN` for this integration (host network is already how
node-X runs).

Private and loopback destinations are refused: node-X adds a `resolve` rule and an
`ip_is_private` -> `reject` rule scoped to the sidecar's inbound tags (`anytls-in`, and
`naive-in` when naive is on), so a client cannot reach the node's own services or its
private networks (node-X#8; earlier node-X releases allowed it).

This is the same "leave via the node WAN" idea as qWDTT v1 (`docs/qwdtt.md`), but
implemented as a normal proxy outbound rather than sidecar NAT.

## Port

Default listen port: **56010/tcp**. It is configurable per node (and has a global
default). **:443 is rejected** — Xray already binds it. The sidecar must fail clearly
if the chosen TCP port is taken; it does not walk to the next port.

Reserved for later inbounds in the **same** sing-box process (not implemented here):

- mieru: 56011
- naive: 56012

TrustTunnel, when added, will be a separate official binary, not an inbound in this
sidecar.

## TLS certificates

AnyTLS requires TLS on the inbound. v1 sources, in order of instance configuration:

1. **Panel-provided PEM** (`cert_source = pem`): `certificate_pem` + `key_pem` on the
   instance, falling back to the global defaults on `anytls_settings`. The node agent
   writes them to files under `/var/lib/remnawave/singbox/` and points sing-box at those
   paths.
2. **Node-local files** (`cert_source = files`): `certificate_path` + `key_path` already
   on the node.
3. **Self-signed** (`cert_source = self-signed`, the default): the node agent generates
   a certificate for the configured SNI (or `anytls.remnawave` if SNI is empty).
   Subscription links then include `insecure=1`.
4. **Auto** (`cert_source = auto`): node-X looks for an existing certificate on the node,
   exactly like naive `auto` (see `docs/naive.md`).

### `auto`: certificate found on the node

The panel sends `tls: { enabled: true, auto: true, serverName?, autoDomains? }`.
`serverName` is the listener SNI (instance SNI, else the settings default SNI);
`autoDomains` are the public host names of that node: addresses of AnyTLS hosts bound
to it, the listener `endpoint`, the node address (IP literals are dropped).

node-X searches, in this order (`SINGBOX_CERT_SEARCH_PATHS=/a:/b` first):

- `/etc/letsencrypt/live` (certbot, also what remnawave-reverse-proxy uses; wildcard
  and `-0001` lineages included)
- `/root/.acme.sh`, `~/.acme.sh` (`<domain>/`, `<domain>_ecc/`), `/acme.sh`
- Caddy storage: `/var/lib/caddy/.local/share/caddy/certificates`,
  `/root/.local/share/caddy/certificates`, `/data/caddy/certificates`,
  `/var/lib/remnawave/caddy-data/caddy/certificates`
- `/etc/nginx/ssl`, `/etc/remnawave/certs`, `/var/lib/remnawave/certs`

Rules: exact DNS SAN beats a wildcard; expired / not-yet-valid certificates and keys
that do not belong to the certificate are skipped; longest validity wins.

**Nothing found: there is no self-signed fallback.** The AnyTLS inbound is not started
and the sync / `GET /node/singbox/status` (`inbounds.anytls.error`) say why (what was
searched, what was skipped). naive on the same node keeps running. This keeps the
subscription consistent: links of an `auto` listener do not set `insecure=1` (the
certificate is expected to be valid), so a silent self-signed certificate would make
every verifying client fail without any visible reason. Once a matching certificate
appears (or is mounted), the next sync or the 6 h re-check starts AnyTLS again.

Renewals: re-checked on every sync and every 6 h (`SINGBOX_CERT_RECHECK_MS`); sing-box
is restarted only when the chosen certificate actually changed.

Status `inbounds.anytls.certificate`: chosen `certificatePath`, `keyPath`, matched
`domain`, `wildcard`, `notAfter`, `subject`, `issuer` (no key contents).

node-X runs in Docker: mount the certificate directory read-only into the node
container (`live/` holds symlinks into `archive/`, so mount the whole directory):

```yaml
services:
  remnanode:
    volumes:
      - /etc/letsencrypt:/etc/letsencrypt:ro
      # acme.sh:  - /root/.acme.sh:/root/.acme.sh:ro
      # Caddy (same compose file): - caddy_data:/var/lib/remnawave/caddy-data:ro
```

The default for new AnyTLS listeners stays `self-signed`; `auto` is opt-in per listener.

Reality, ECH and certificate pins are out of scope for v1.

## Users and instances

- One AnyTLS inbound per node (`anytls_instances`, unique `node_uuid`).
- Users share that inbound: one `anytls_users` row per panel user, with a password and
  a sing-box user `name` (the panel username). The same password works on every node,
  like qWDTT, not like AWG peers.
- `hosts.is_anytls` (default false) marks a subscription face (remark, public address,
  port) bound to exactly one node. A host can be only one of qWDTT, AWG, olcRTC or
  AnyTLS.
- `internal_squads.include_anytls` (default false) grants squad members an AnyTLS user
  the same way `include_qwdtt` / `include_awg` work.

## Node contract

The StartXray payload and the dedicated sync endpoint share one object, under
`internals.integrations.singbox` (not `integrations.anytls`). One key and one sidecar
process; mieru and naive will be extra sections on the same object later.

```
POST /node/singbox/sync
GET  /node/singbox/status
```

Typed copy: `src/common/axios/singbox-node.contract.ts` (keep in sync with node-X
`libs/contract`).

`INodeSingboxSyncRequest`:

```ts
{
  enabled: boolean,
  anytls: {
    listen: string,          // "0.0.0.0" or "::"
    listenPort: number,      // default 56010, never 443
    users: { name: string, password: string }[],
    paddingScheme?: string[],
    tls: {
      enabled: true,
      serverName?: string,
      alpn?: string[],
      certificate?: string,      // PEM
      key?: string,              // PEM
      certificatePath?: string,  // node-local path
      keyPath?: string,
    }
  } | null
  // reserved: mieru?: … | null; naive?: … | null
}
```

Status reports the process (binary, version, pid, running) and an `inbounds.anytls`
section (listen port, user count, whether TLS is configured). `egress` is `'direct'`.

Sync without an Xray restart is the same pattern as `POST /node/qwdtt/sync` and
`POST /node/awg/sync`.

## Subscription output

Links follow 3s-ui `anytlsLink` / `getTlsParams` so AntiBS2client can parse them
(it already understands `anytls://`):

```
anytls://<password>@<host>:<port>?security=tls&sni=…&alpn=h2,http/1.1&insecure=1#<remark>
```

- Userinfo is the password only (`url.User(password)`), not `name:password`.
- `security=tls`. `insecure=1` when the instance (or global default) says so.
- `alpn` is written raw (commas and `/` unescaped), same as 3s-ui `encodeParams`.
- `sni` is included when set. Optional `fp` is omitted in v1 unless a fingerprint is
  stored later.
- One link per visible `is_anytls` host bound to a node that has an instance, for
  users who have an enabled `anytls_users` row and pass squad visibility. The raw-node
  fallback (one link per instance) runs only when no `is_anytls` host exists at all,
  same rule as AWG/qWDTT.
- Endpoint order: host address + host port, then instance `endpoint`, then the node
  address. A private node address is never used.
- Remark: the host's `remark`, then the node name, then the global settings remark
  (`AnyTLS` by default).
- Attached to the normal subscription (XRAY_BASE64, JSON, YAML) with the same
  `attach*ToRenderedSubscription` path as qWDTT and AWG.

## Settings API

Admin routes live under `/api/anytls` (see `libs/contract/api/controllers/anytls.ts`):

- `GET /api/anytls` — settings, instances, users, and last known node status
- `PATCH /api/anytls` — global defaults (enabled, listen, default port, TLS, padding,
  remark, `insecure`)
- `GET/PUT /api/anytls/instances` and `DELETE /api/anytls/instances/:nodeUuid`
- `GET/PUT /api/anytls/users` and `DELETE /api/anytls/users/:userId`
- `GET /api/anytls/users/:userId/link` — admin preview of `anytls://` links
- `POST /api/anytls/restart` — `POST /node/singbox/sync` on every assigned node
- `GET /api/anytls/status` — `GET /node/singbox/status` from those nodes
- `GET /api/anytls/subscription` — admin preview (passwords masked)

Public subscription:

- Links are also attached to the user's normal subscription
  (`attachAnytlsToRenderedSubscription`, same path as qWDTT/AWG).
- Dedicated JSON document: `GET /api/sub/:shortUuid/anytls`.

Host `is_anytls` and squad `include_anytls` are already on the host and internal-squad
APIs. Enabling `include_anytls` auto-grants an AnyTLS user (generated password) to
squad members, the same way `include_qwdtt` works.

StartXray and start-all-nodes attach the payload under
`internals.integrations.singbox` (`SINGBOX_INTEGRATION_KEY`). After settings, users
or instances change, the panel also calls `POST /node/singbox/sync` without restarting
Xray.

## What is still out of scope

- Frontend settings / host / squad UI (follow-up frontend-X PR).
- Installer, ufw, or production rollout.
- mieru, naive, or TrustTunnel (same sing-box process later; TrustTunnel stays a
  separate official binary).
- Traffic counters (sing-box clash API / connection stats can be added later).
- Routing AnyTLS traffic into an Xray inbound or a TUN.
