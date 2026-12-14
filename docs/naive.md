# naive in Remnawave X

This document is the contract for the naive integration in the samur005 Remnawave X forks
(`backend-X`, `node-X`; `frontend-X` follows). Combined work stays under **AGPL-3.0-only**,
same as Remnawave X. Logic is ported from [samur005/3s-ui](https://github.com/samur005/3s-ui)
(`core/protocol/naive/`, `util/genLink.go` `naiveLink`, GPL-3.0), not from LucX
(`internal/lucx/*`, PolyForm Noncommercial — do not copy).

naive is a **second inbound of the same official sing-box sidecar** that serves AnyTLS
(pinned sing-box **v1.14.7**, run unmodified as its own process, see `docs/anytls.md`).
The sing-box `naive` inbound speaks the NaiveProxy protocol (HTTP/2 CONNECT over TLS, and
HTTP/3 over QUIC) with HTTP Basic users. We do not vendor sing-box or Chromium source.

## Architecture

```
  Client (naive+https:// / naive+quic:// / http2:// link)
       |  TLS over TCP (HTTP/2) and/or QUIC (HTTP/3), default port 56012, never :443
       v
  official sing-box sidecar on the node   (same process as AnyTLS)
       |  naive inbound  -->  direct outbound
       v                      (private / loopback destinations REJECTED, naive inbound only)
  node's default WAN

  Remnawave X Node agent  -- supervises sing-box, writes config.json
       ^
       |  StartXray internals.integrations.singbox  (anytls + naive together)
       |  and POST /node/singbox/sync  (no Xray restart)
       |
  Remnawave X Backend  -- settings, listeners, users, links
```

Reserved Remnawave X sidecar ports: AnyTLS 56010/tcp, mieru 56011, naive 56012 (tcp and
udp). Port 443 is refused by both the panel and the node. A naive port equal to the AnyTLS
port is refused by the node; a port already taken (TCP, or UDP for QUIC) fails the sync
with `TCP port N is already in use` / `UDP port N is already in use`.

## Egress and private networks

Egress is `direct` (the node's own source address), like AnyTLS. node-X adds two route
rules (`resolve`, then `reject` for `ip_is_private`) scoped to the sidecar's inbound tags
(`anytls-in`, `naive-in`), so a client cannot reach the node's loopback or private
networks through either inbound (verified, see below; node-X#8 closed the same gap for
AnyTLS, which previously reached loopback).

## One payload per node

AnyTLS and naive share one sing-box process, so the backend always sends **both** sections
in one payload; otherwise either module's sync would switch the other off. `AnytlsService`
builds the payload (`getNodePayload`) and asks the naive module for its section through the
CQRS query `GetNaiveInboundQuery` (no module import cycle). `enabled` is true when either
section has an inbound. The start-node / start-all-nodes processors are unchanged.

- Deleting an AnyTLS listener sends what is left (naive), and the other way round, instead
  of "everything off".
- naive with **no valid user** produces no inbound (node-X refuses a naive inbound without
  users, and one refused section would also stop AnyTLS). Deleting the last user stops the
  naive listener on the next sync.
- The `naive` key is left out of the payload when absent, so an older node-X still accepts it.

## Data model (backend-X)

| Table                           | Purpose                                                                                                                                                                                                         |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `naive_settings` (one row)      | `enabled`, `remark`, `default_listen_port` (56012), `default_network` (`both`), `default_quic_congestion_control` (`''`), default SNI / ALPN (`''` = none) / insecure, default PEM                              |
| `naive_instances` (one/node)    | `listen`, `listen_port`, `network` (`''` = settings default), `quic_congestion_control` (`''` = default), `sni`, `alpn`, `insecure`, cert source (`auto` default / `pem` / `files` / `self-signed`), `endpoint` |
| `naive_users`                   | per panel user: `name` (the panel username), `password`, `enabled`, `granted_manually`                                                                                                                          |
| `hosts.is_naive`                | host is the subscription face of the naive listener on its single bound node                                                                                                                                    |
| `internal_squads.include_naive` | squad members get naive access automatically (auto-granted rows are disabled again when they leave)                                                                                                             |

A host is exactly one of qWDTT / AWG / olcRTC / AnyTLS / mieru / naive, must be bound to
exactly one node, and must use a public address (`A044C`, `A044G`–`A044J`).

`network`: `tcp` = HTTP/2 only, `udp` = HTTP/3 (QUIC) only, `both` = both (sing-box default
when unset). `quic_congestion_control`: `bbr` | `cubic` | `reno`, applies to QUIC only.
User names must not contain `:` (Basic auth separator) or control characters.

TLS certificate sources: `auto` (default for new listeners), PEM, files on the node, or
self-signed generated by node-X. **Naive clients validate the certificate**: a self-signed
listener only works with a client that is told to trust it (`insecure=1`); for real use
give the listener a certificate for its public name.

### `auto`: certificate found on the node

The panel sends `tls: { enabled: true, auto: true, serverName?, autoDomains? }`.
`serverName` is the listener SNI (if set); `autoDomains` are the public host names of
that node: addresses of naive hosts bound to it, the listener `endpoint`, the node
address (IP literals are dropped). node-X then searches certbot
(`/etc/letsencrypt/live`, wildcard and `-0001` lineages), acme.sh (`/root/.acme.sh`,
`~/.acme.sh`), Caddy storage, `/etc/nginx/ssl`, `/etc/remnawave/certs`,
`/var/lib/remnawave/certs` (plus `SINGBOX_CERT_SEARCH_PATHS`):

- exact SAN for the SNI first, then the other names, then `*.parent` wildcards;
- expired / not-yet-valid certificates and keys that do not belong to the certificate
  are skipped; the longest validity wins;
- nothing found → the naive inbound is not started and the sync / `GET
  /node/singbox/status` say why; AnyTLS on the same node keeps running. There is no
  silent self-signed fallback;
- renewals: re-checked on every sync and every 6 h, files re-read when they change,
  sing-box restarted only when the chosen certificate actually changed;
- status `inbounds.naive.certificate`: chosen file, key path, matched domain,
  wildcard flag, `notAfter`, subject, issuer (no key contents).

node-X runs in Docker: mount the certificate directory read-only into the node
container. For certbot (what remnawave-reverse-proxy uses) mount the whole
`/etc/letsencrypt`, because `live/` links into `archive/`:

```yaml
services:
  remnanode:
    volumes:
      - /etc/letsencrypt:/etc/letsencrypt:ro
```

Links of an `auto` listener do not set `insecure=1` (the certificate is expected to be
valid). Existing listeners keep their stored source; migration
`20261207120300_naive_cert_source_auto` only changes the column default.

## Node contract

`internals.integrations.singbox` on StartXray, and `POST /node/singbox/sync`; the `naive`
section next to `anytls`:

```json
{
  "enabled": true,
  "anytls": { "...": "unchanged, see docs/anytls.md" },
  "naive": {
    "listen": "0.0.0.0",
    "listenPort": 56012,
    "network": "both",
    "users": [{ "name": "alice", "password": "..." }],
    "quicCongestionControl": "bbr",
    "tls": {
      "enabled": true,
      "serverName": "naive.example.com",
      "certificate": "PEM",
      "key": "PEM"
    }
  }
}
```

`quicCongestionControl` and the TLS fields are optional; `tls.auto` / `tls.autoDomains`
replace the PEM / path fields for cert source `auto`. `GET /node/singbox/status` reports
`inbounds.naive` (port, network, users, tls, and `certificate` for `auto`) next to
`inbounds.anytls`.

## Links

Exactly `naiveLink` in 3s-ui `util/genLink.go`. Per public address:

1. the legacy `http2://` link: `http2://<StdEncoding base64 of "user:pass@host:port">?padding=1[&peer=<sni>][&alpn=<alpn>][&insecure=1]&tfo=0#<remark>`
   (the remark is left out when empty);
2. per network the inbound listens on: `naive+https://` (tcp, name suffix `-h2`) and/or
   `naive+quic://` (udp, suffix `-h3`); both for `both`:
   `naive+https://<user>:<pass>@<host>:<port>?<same query>#<remark>-h2`.

- fixed query order `padding`, `peer`, `alpn`, `insecure`, `tfo`; values `QueryEscape`d;
  `alpn` stays raw (`h2,http/1.1`) and is dropped when it holds characters outside the ALPN
  set; `peer` is the trimmed SNI; `tfo` is always `0`;
- userinfo escaped like Go `url.UserPassword`, fragment like Go's fragment encoding, an
  IPv6 literal is bracketed (`HostForURI`);
- no name or password → no link; a self-signed listener sets `insecure=1`.

`naive+quic://` is emitted because the v1.14.7 naive inbound and outbound support QUIC
(`network` `udp`/both, outbound `quic: true`), as 3s-ui does.

Link selection (`default_link_select` / instance `link_select`, `default_include_legacy_link` / instance `include_legacy_link`):

- link select `all` (default): both modern links, as above; `h2`: only `naive+https://` (`-h2`); `h3`: only `naive+quic://` (`-h3`).
- legacy link: on (default) emits the `http2://` link, off drops it.
- the instance value `''` inherits the settings default; instance legacy override is `''` | `on` | `off`.
- the choice is intersected with the listener network: a tcp listener never gets `-h3`, a udp listener never gets `-h2`. Choosing `h3` on a tcp listener (or `h2` on udp) therefore emits no modern link; only the legacy link remains if it is enabled.
- suffixes stay `-h2` / `-h3` even when only one modern link is emitted.

Tests (`bun run test:naive`) compare against links printed by Go from the verbatim 3s-ui
functions (six fixtures: password with `@ / ? %`, IPv6, bracketed IPv6, unicode name and
remark, tcp/udp/both, insecure + ALPN, an ALPN injection attempt).

Link server: the host address, then the listener `endpoint`, then the node address;
private/local addresses are skipped. With no naive hosts at all, every enabled listener
yields links (remark = node name).

## Subscriptions

- Regular subscription: naive links are appended like AnyTLS links (base64 list, or a
  `naive: { links }` block in JSON / YAML templates).
- Public JSON: `GET /api/sub/<shortUuid>/naive` →
  `{ "remark": "...", "profiles": [{ "remark", "server", "port", "uri" }] }`, 404 when the
  user has no naive access. Each address yields up to three profiles (`http2://`, `-h2`, `-h3`).

## Panel API

`/api/naive`: `GET` / `PATCH` settings, `GET|PUT /instances`, `DELETE /instances/:nodeUuid`,
`GET|PUT /users`, `DELETE /users/:userId`, `GET /users/:userId/link`, `POST /restart`,
`GET /subscription` (admin preview, credentials masked), `GET /nodes/status`.
Errors `A297`–`A304`.

## Verification

- `bun run test:naive` (node:test style, run by bun like `test:mieru`).
- Box-only end to end, no VPS: payload and links generated by this module, config written
  by node-X's supervisor, **official sing-box 1.14.7** as server (AnyTLS + naive in one
  process, re-sync kept the same pid) and as client (`naive` outbound, libcronet) built from
  the generated `naive+https://` and `naive+quic://` links (percent-decoding gave the right
  credentials): HTTPS request through each returned 200; loopback destinations by IP and as
  `localhost` were refused on both transports, and the AnyTLS inbound of the same process
  worked and refused loopback too (after the node-X#8 AnyTLS guard).
- Not verified: the legacy `http2://` link (no official client in the box that reads it),
  real NaiveProxy (Chromium) client, a publicly trusted certificate.

## Merge order

backend-X `#20` (AnyTLS test fix) → `#21` (mieru) → the naive PR (stacked on `#21`; it also
needs `#20` to build). node-X `#6` (build fix) → `#7` (mieru) → the naive PR (based on `#6`).
