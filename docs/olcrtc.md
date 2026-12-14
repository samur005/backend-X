# olcRTC in Remnawave X (panel)

olcRTC ([ghostlane-project/olcrtc](https://github.com/ghostlane-project/olcrtc),
Apache-2.0, pinned to v0.15.1 on the node) tunnels traffic through a WebRTC
video-call room (Jitsi, Yandex Telemost, WB Stream, SaluteJazz, VK Calls,
MTS Link, MAX). The node runs the `olcrtc` server inside the room. Clients get
an `olcrtc://` URI and join the same room.

This is original code written for the samur005 Remnawave X forks under
**AGPL-3.0-only**. No LucX (PolyForm) code is used. Field names and URI/sub
formats come from the upstream olcrtc docs (`docs/settings.md`, `docs/uri.md`,
`docs/sub.md`).

It follows the same layout as qWDTT and AWG:

- one settings row and one server per node;
- one auto-generated key per user;
- a per-node payload in `StartXray` `internals.integrations.olcrtc`, with live
  sync through `POST /node/olcrtc/sync`;
- an `is_olcrtc` host type;
- links appended to the normal subscription.

The node side is node-X PR #3 (`src/integration-modules/olcrtc`).

## Data model

There is one migration, `20261202120000_add_olcrtc`, and it is additive only:

| Entity                     | Purpose                                                                                                                                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `olcrtc_settings`          | One row: enabled, remark, default provider/transport, auto-generate rooms, default Jitsi instance, DNS, default max session duration                                                                                   |
| `olcrtc_servers`           | One per node (`node_uuid` unique, cascade): provider, transport (`''` = provider default), room id, auto-generate flag, Jitsi instance, `auth_token` (wbstream/max), DNS, DTLS profile, stats port, tuning JSON, debug |
| `olcrtc_peers`             | One per user: `key` (64 hex chars = 32 random bytes, unique), enabled                                                                                                                                                  |
| `olcrtc_user_node_traffic` | Baseline per (user, node): `last_*` (NULL = not seen yet), `reported_*`                                                                                                                                                |
| `hosts.is_olcrtc`          | Subscription face bound to exactly one node. It is not an Xray inbound, and no public-address check applies (clients join the room, not the host)                                                                      |

**The VK organizer token is never stored.** It is accepted only as a
transient field:

- `POST /api/olcrtc/servers/:uuid/generate-room`;
- `organizerToken` on server create/update.

From there it goes to `POST /node/olcrtc/generate-room` and nowhere else.
Sync payloads never carry it.

## Automation

- **Keys:** every user gets a key in these cases:
  - when olcRTC is enabled;
  - through the bulk endpoint `POST /api/olcrtc/users/generate-keys`
    (`rotateAll` regenerates every key);
  - after users are created or updated (`SyncOlcrtcUsersCommand`);
  - on the first subscription fetch;
  - from the per-minute cron.

  The node gets only the keys of ACTIVE users whose key is enabled, as
  `{ id: "<users.id>", key }`.

- **Rooms:**
  - With `autoGenerateRoom` and an empty room id, the node creates the room
    itself (jitsi: random room on the instance; salutejazz: upstream
    `mode: gen`).
  - When sync, or a status call, returns `roomGenerated: true`, the panel
    saves `roomId`. From then on the room is stable and goes into
    subscriptions.
  - `generate-room` forces a new room and re-syncs the node.
  - vkcalls needs a VK organizer token, or a room link set by hand.
  - telemost, wbstream, mtslink and max need a room created by hand.
- **Sync:**
  - `StartXray` includes `olcrtc` for every node that has a server.
  - The per-minute cron (`OLCRTC_MAINTENANCE`) pushes only the payloads whose
    fingerprint changed (user expired, key rotated, room saved).
  - Settings, server or user changes trigger a background sync.
- **Traffic:** the same cron reads `GET /node/olcrtc/traffic` and charges
  positive per-(user, node) deltas to `user_traffic` and
  `nodes_user_usage_history`:
  - first sighting = baseline only;
  - a counter that went down means olcrtc restarted, so it counts from 0.

## Admin API (`/api/olcrtc`, admin JWT)

| Method | Path                           | Purpose                                                    |
| ------ | ------------------------------ | ---------------------------------------------------------- |
| GET    | `/`                            | settings, servers, provider × transport matrix, key counts |
| PATCH  | `/`                            | update settings (enable provisions keys)                   |
| GET    | `/servers`                     | list servers                                               |
| POST   | `/servers`                     | create server for a node (+ optional `organizerToken`)     |
| PATCH  | `/servers/:uuid`               | update server                                              |
| DELETE | `/servers/:uuid`               | delete server and stop olcrtc on the node                  |
| POST   | `/servers/:uuid/generate-room` | node creates a room, panel saves `roomId`                  |
| GET    | `/servers/:uuid/status`        | live node status (link up/connecting/down, keys, logs)     |
| POST   | `/sync`                        | push every server now                                      |
| GET    | `/users?start&size&search`     | keys page with traffic                                     |
| POST   | `/users/generate-keys`         | create missing keys / rotate all                           |
| PATCH  | `/users/:userId`               | enable/disable or rotate one key                           |
| GET    | `/users/:userId/links`         | `olcrtc://` links + sub.md preview                         |

Valid provider × transport pairs (upstream E2E matrix; the first one listed
is the default):

| Provider   | Transports                                        |
| ---------- | ------------------------------------------------- |
| jitsi      | datachannel, vp8channel, seichannel, videochannel |
| telemost   | vp8channel, videochannel                          |
| wbstream   | vp8channel, seichannel, videochannel, datachannel |
| salutejazz | datachannel                                       |
| vkcalls    | vp8channel                                        |
| mtslink    | vp8channel                                        |
| max        | datachannel                                       |

Extra rules: wbstream with datachannel needs `authToken`, and max always
needs `authToken`.

## Subscription

URI (olcrtc `docs/uri.md` v1):

```
olcrtc://<Provider>?<Transport>[<params>]@<RoomID>#<Key>$<Name>
```

- `<params>` is emitted only for tuning that has been set:
  - vp8: `vp8-fps`, `vp8-batch`;
  - sei: `fps`, `batch`, `frag`, `ack-ms`;
  - video: `video-*`.
- Name:
  - the `is_olcrtc` host remark, trimmed;
  - else the node name, else the settings remark, else `olcRTC`.

  It is never prefixed with "olcRTC" and never gets " · host" appended.
  `$` and newlines are stripped.

- Servers without a saved room id are skipped. Users who aren't ACTIVE and
  disabled keys get no links.
- Hosts use the same squad visibility rule as qWDTT/AWG. The raw-server
  fallback (one entry per server, named after the node) runs only when no
  `is_olcrtc` host exists at all. If hosts are configured but disabled,
  hidden or outside the user's squads, the user gets no olcRTC link.
- `internal_squads.include_olcrtc` is the same kind of flag as
  `include_awg` / `include_qwdtt`: it is how an admin adds olcRTC to a
  squad. Until at least one squad has the flag, every user still gets
  links according to host visibility (keys remain per-user). Once any
  squad includes olcRTC, only members of those squads receive links;
  everyone else gets `[]` with no raw-server fallback.
- Links are appended to the XRAY_BASE64 subscription. Old `olcrtc://` lines
  are replaced. Other formats are left unchanged.
- `GET /api/sub/:shortUuid/olcrtc` returns olcrtc `docs/sub.md` text, with
  `#name`, `#update`, `#refresh`, `#used`, `#available` and a `##name` per
  server. `?format=json` returns JSON instead.

## Notes

- Every user still has a key. Host squads (`internal_squads_mode` +
  `internal_squad_host_links`) control which `is_olcrtc` hosts a user
  sees. `include_olcrtc` on a squad, once used, further limits who
  receives any olcRTC links at all.
- salutejazz anonymous room creation currently answers 403 upstream. Set a
  `code:password` room by hand for it.
- Generate-room and sync can take up to about 60 s (salutejazz gen), so the
  panel waits up to 90 s.
