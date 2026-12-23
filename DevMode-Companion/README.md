# DevMode Companion

A small service on the TV that reports the LG webOS Developer Mode session over
the local network, so the Home Assistant add-on `lg-webos-devmode-mgmt` can read
the token and the TV's own countdown without SSH, the key server or a passphrase.
Target: webOS 6 to 26; tested only on webOS 11.2.0 so far (see "Status").

|               | Rooted TV (Homebrew Channel)                                                  | Unrooted TV (Developer Mode only)                      |
| ------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| Backend       | `native/`: Rust, static binary, std only, no `unsafe`                         | `service/` + `app/`: JS service and pairing app        |
| Memory        | a few MB; bounded buffers, at most 4 connections                              | a Node process; tens of MB                             |
| Session token | read from `/var/luna/preferences/devmode_enabled`                             | the same file; readable by the service on webOS 11.2.0 |
| Time left     | luna `devSessionTimeStatus` (public, then private bus), then `devSessionTime` | denied on webOS 11.2.0, so `null`                      |
| Starts        | at boot (`init.d`)                                                            | when the app is opened; again after every TV restart   |

Both speak the same protocol: see [PROTOCOL.md](PROTOCOL.md). The add-on tries
the companion first and falls back to SSH, then to the saved token.

## Build and test

```sh
cd native  && cargo test && cargo clippy --all-targets -- -D warnings
cd service && node --test test/
# cross-build for the TV (musl targets installed with rustup). Use armv7: the webOS 11.2.0
# test TV has an aarch64 kernel but a 32-bit ARM userland, so only armv7 binaries run there.
cd native && cargo build --release --target armv7-unknown-linux-musleabihf
cd native && cargo build --release --target aarch64-unknown-linux-musl   # only if the TV's userland is 64-bit
```

## The TV screen (unrooted app)

Opening **DevMode Companion** shows, refreshed every 2 s: the service state and port, this TV's
address and Developer Mode state, whether Home Assistant is **Connected** (it pinged in the last
150 s), **Paired, not connected** or **Waiting**, the server address Home Assistant connects from,
token reads, and refused attempts with their address. The pairing code is hidden once paired; press
OK to show it for 30 seconds. Uninstalling the app on the TV deletes its folder and with it the
secret, so a new code is made: reinstall over the old app instead.

## Renewing the session (unrooted app)

The service can extend the Developer Mode session itself, the same call the
[webOS Token Refresh](https://repo.webosbrew.org/apps/com.pirate.refresh/) app makes
(`ResetDevModeSession.dev` at developer.lge.com), but without handing the token to a
third-party server: it only ever goes to LG over HTTPS.

- **Automatic:** every 30 minutes the service checks the time left and renews when less than
  900 h is left. On by default; the Yellow key on the TV screen turns it off and on (remembered).
- **Manual:** the Green key on the TV screen, or `POST /v1/refresh` with the pairing secret
  (see `PROTOCOL.md`), for example from a Home Assistant automation.
- **At 900 h or more nothing renews**, manual requests included: LG is not asked to renew, the TV
  screen shows "Not needed" with the hours left, and `POST /v1/refresh` answers `409`. If the time
  left is unknown, the automatic renewal waits and a manual one is still allowed.
- It runs only while the TV and this service are on. It cannot renew a TV that stays off past
  the session's end, which is what a server-side renewal service is for.
- Renewal needs no root, but the Rust backend has no TLS, so only the unrooted JS backend does it.

## Rooted install

1. Copy `devmode-companion` (the release binary for the TV's CPU) to
   `/home/root/devmode-companion/` and `native/init/devmode-companion` to
   `/var/lib/webosbrew/init.d/`, then reboot or run the script.
2. Read the pairing secret: `/home/root/devmode-companion/devmode-companion --print-secret --secret-file /home/root/devmode-companion/secret`.
3. In the add-on set the TV's `app_secret` (without dashes) and, if you changed
   it, `app_port` (default 9981).

## Unrooted install

Package `app/` with `service/` (`ares-package app service`), install with
`ares-install`, open **DevMode Companion** on the TV, and enter the code it shows
as `app_secret`. Open the app again after each TV restart.

### App icons

`assets/icon.svg` is the source of `app/icon.png` (80x80) and `app/largeIcon.png` (130x130), the
two sizes LG documents for `appinfo.json`. After changing it, render both with headless Chrome:

```sh
# in DevMode-Companion/; repeat with 130,130 and largeIcon.png
chrome --headless --user-data-dir="$(mktemp -d)" --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=80,80 --screenshot="$PWD/app/icon.png" "file://$PWD/assets/icon.svg"
```

Raise `version` in `app/appinfo.json` with it, so that the launcher does not keep a cached icon.

## Status

Tested on one TV: webOS 11.2.0 (platform 11, 2026), unrooted, `ares-install`.

- **Works (unrooted JS backend):** the service starts when the app is opened, answers `/v1/health` and
  `/v1/stats`, reports `webos` from `/var/run/nyx/os_info.json` (`webos_release`), reads the session
  token (the file is world-readable and visible from inside the service), serves it on `/v1/token`
  with the secret, and refuses a wrong one. Resident memory is about 23 MB.
- **Time left unrooted:** the TV's own countdown is not readable (`devSessionTimeStatus` is denied,
  `/var/luna/preferences/devSessionTime` does not exist). Instead the service asks LG's server, like LG's own
  app: `https://developer.lge.com/secure/CheckDevModeSession.dev?sessionToken=<token>` answers `errorMsg: "999:34:51"`.
  Verified on webOS 11.2.0; `/v1/stats` shows `remain_source: "lg-server"`, cached 10 minutes, `null` if LG is
  unreachable. The token is sent to developer.lge.com over HTTPS. The TV's Developer Mode app can show a lower,
  older number (988 h vs 999 h seen) until it re-reads at a reboot; the server value is the current one.
  The Rust backend has no TLS and keeps luna/file only.
- **Renewal is only half tested on a TV:** on webOS 11.2.0 the Green key with 985 h left answered "Not needed" and
  the countdown did not change. The renewal itself (below 900 h) is implemented from the Token Refresh project's
  documented endpoint and covered by unit tests with a fake LG; confirm `last_refresh_ok` on a real TV.
- **Not tested:** the rooted Rust backend (no rooted TV yet), other webOS versions, whether a rooted
  `luna-send` may call the countdown, and whether the service survives long idle periods.
- **Found on the way:** the service cannot write `/media/developer` or its `temp` folder; it keeps the
  secret in its own `data` folder, which is kept when the app is reinstalled. The TV's userland is
  32-bit ARM (see the build note above).

## Security

Plain HTTP on the LAN: anyone who can sniff the network can read the secret and
the token. Keep the TV on a trusted network. `/v1/stats` needs no secret and
reveals only whether Developer Mode is on and the hours left. The secret is 60
bits, compared in constant time, with a 60-second lockout after 5 wrong tries.
