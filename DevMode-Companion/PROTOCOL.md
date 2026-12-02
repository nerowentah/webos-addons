# DevMode Companion wire protocol, version 1

Spoken by both TV-side backends (rooted: Rust binary; unrooted: JS service) and
by the Home Assistant add-on `lg-webos-devmode-mgmt` (`tvapp.py`). A client must
not need to know which backend answers.

Transport: plain HTTP/1.1 on one TCP port (default **9981**; never 9991 or 9922).
Every response closes the connection.

## Limits (both backends enforce them)

- GET only. Any other method gets `405`. A request with a body
  (`Content-Length` other than 0, or `Transfer-Encoding`) gets `400`.
- Request line plus headers: at most 4096 bytes (`431` above that).
- Complete request within 2 s of connecting, else the connection is dropped.
- At most 4 connections at once; a fifth gets `503` (native) or is closed (JS).
- After 5 wrong secrets, `/v1/token` answers `429` for 60 s to everyone.

## Endpoints

### `GET /v1/health`

`200`, `text/plain`, body `ok`. No auth.

### `GET /v1/stats`

`200`, JSON, no auth. The session token is never in this answer.

```json
{
  "v": 1,
  "mode": "native",
  "webos": "6.1.0",
  "devmode": true,
  "remain_hours": 980.2,
  "remain_source": "tv",
  "token_present": true,
  "uptime_s": 3600,
  "rss_kb": 2100,
  "token_reads": 3,
  "last_token_read_s": 42,
  "paired_contact_s": 12,
  "last_error": null
}
```

| field               | type                 | meaning                                                                                                    |
| ------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------- |
| `v`                 | int                  | protocol version, `1`                                                                                      |
| `mode`              | `"native"` or `"js"` | which backend answered                                                                                     |
| `webos`             | string or null       | webOS release, if the TV tells                                                                             |
| `devmode`           | bool or null         | whether a session token exists; null when the backend cannot tell                                          |
| `remain_hours`      | number or null       | session countdown, in hours                                                                                |
| `remain_source`     | string or null       | `tv` (luna/file) or `lg-server` (LG's session check); null when `remain_hours` is null                      |
| `token_present`     | bool                 | whether `/v1/token` can serve a token right now                                                            |
| `uptime_s`          | int                  | seconds since the service started                                                                          |
| `rss_kb`            | int or null          | resident memory of the service                                                                             |
| `token_reads`       | int                  | how many times `/v1/token` handed out the token since the service started                                  |
| `last_token_read_s` | int or null          | seconds since the last such answer; null if none yet                                                       |
| `paired_contact_s`  | int or null          | seconds since the last request that carried the right secret (`/v1/token` or `/v1/ping`); null if none yet |
| `last_error`        | string or null       | short reason when a value is null                                                                          |

Clients must ignore unknown fields. A null is "unknown", not an error.

### `GET /v1/ping`

Header `Authorization: Bearer <secret>`. `200 {"ok":true}` when the secret is right; `401` and `429` as for `/v1/token`. It reads no token. The add-on calls it about once a minute while the TV is on, so the TV can show whether Home Assistant is connected.

### `GET /v1/token`

Header `Authorization: Bearer <secret>` (the 12-character pairing secret).

| status | body                            | meaning                                                                 |
| ------ | ------------------------------- | ----------------------------------------------------------------------- |
| 200    | `{"token":"..."}`               | the Developer Mode session token                                        |
| 401    | `{"error":"unauthorized"}`      | missing or wrong secret                                                 |
| 404    | `{"error":"no_token"}`          | Developer Mode is off (no token on the TV)                              |
| 404    | `{"error":"token_unavailable"}` | this backend cannot read the token (unrooted TVs, if the TV forbids it) |
| 429    | `{"error":"locked"}`            | too many wrong secrets                                                  |

### anything else

`404 {"error":"not_found"}`.

## Pairing secret

12 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, shown on the TV in groups
of four (`ABCD-EFGH-JKLM`). The client sends it without dashes. It is generated
once on the TV from the system random source and kept on the TV with mode 0600.
It is compared in constant time.

The channel is plain HTTP on the local network. The secret and the token can be
read by anyone who can sniff that network; keep the TV on a trusted VLAN.
