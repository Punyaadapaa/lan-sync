# LAN-Sync

[![CI](https://github.com/Punyaadapaa/lan-sync/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Punyaadapaa/lan-sync/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/Punyaadapaa/lan-sync?sort=semver)](https://github.com/Punyaadapaa/lan-sync/releases)

Transfer files and sync clipboard text between devices on the same Wi-Fi, with no account, no cloud relay and no internet connection. One machine runs the Go engine (the host); every other device joins from its browser by scanning the QR code or typing the room PIN. Files move directly between browsers over WebRTC DataChannel, and clipboard text syncs over the room WebSocket.

It sits between Pairdrop (zero-install browser pairing) and LocalSend (offline P2P): zero-install browser access for iPhone, Smart TV and legacy PCs, plus direct local transfers. Today the shipped client is the browser app embedded in the Go engine. A native Android client is planned, not built — see [Status and roadmap](#status-and-roadmap).

![Desktop UI](docs/design/lan-sync-v3-desktop-dark.png)

## Download and run (no Go or Node needed)

Grab a binary from [GitHub Releases](https://github.com/Punyaadapaa/lan-sync/releases/latest), then run it. No toolchain or account is required.

| System | Architecture | Asset |
| :--- | :--- | :--- |
| Windows | x86_64 | `lansync-<version>-windows-amd64.exe` |
| Windows | ARM64 | `lansync-<version>-windows-arm64.exe` |
| macOS | Intel | `lansync-<version>-darwin-amd64` |
| macOS | Apple Silicon | `lansync-<version>-darwin-arm64` |
| Linux | x86_64 | `lansync-<version>-linux-amd64` |
| Linux | ARM64 | `lansync-<version>-linux-arm64` |

```powershell
# Windows (after downloading and verifying, see below)
.\lansync-<version>-windows-amd64.exe
```

```bash
# macOS / Linux
chmod +x lansync-<version>-<os>-<arch>
./lansync-<version>-<os>-<arch>
```

The banner prints the room PIN, LAN URLs, CA fingerprint and discovery status. Open the HTTPS URL on the host, then either scan the QR code from **Pair** or open `https://<host-ip>:8443` on the other device and enter the room PIN.

### Verify the download first

Every release includes `checksums.txt` with the SHA-256 of each asset. The release binaries are **not code-signed** (no paid Windows/macOS signing certificate), so Windows SmartScreen or macOS Gatekeeper may warn you. That is expected for an unsigned open-source binary.

1. Download `checksums.txt` from the same GitHub Release as the binary.
2. Compare the hash:

   ```bash
   # Linux
   sha256sum -c checksums.txt --ignore-missing
   # macOS
   shasum -a 256 -c checksums.txt --ignore-missing
   ```

   ```powershell
   # Windows PowerShell
   Get-FileHash .\lansync-<version>-windows-amd64.exe -Algorithm SHA256
   # or: certutil -hashfile .\lansync-<version>-windows-amd64.exe SHA256
   ```

3. Only if the hash matches exactly, allow the binary to run for this file (Windows: **More info → Run anyway**; macOS: right-click the binary → **Open**, or **System Settings → Privacy & Security → Open Anyway**). If the hash does not match, do not run it.
4. Do not disable antivirus, SmartScreen or Gatekeeper permanently, and only download from `github.com/Punyaadapaa/lan-sync/releases`.

## Quick start from source

Requirements: Go 1.23+ and Node.js 18+ (only for building the web client).

```bash
make all            # builds web-client, copies it into core-engine/web-dist, builds the engine
cd core-engine
./lansync           # Windows: lansync.exe
```

Or run without building the binary:

```bash
make build-web
cd core-engine && go run ./cmd/lansync/
```

The web client is embedded with `go:embed`, so `build-web` must run before `build-go`. `make clean` removes the binary, `node_modules` and the embedded build output.

### Flags

| Flag | Default | Meaning |
| :--- | :--- | :--- |
| `-https` | `:8443` | HTTPS/WSS listen address; empty disables TLS |
| `-http` | empty | Plain HTTP fallback address, e.g. `:8080` (clipboard disabled, insecure) |
| `-pin` | generated once | Overrides the PIN for this run (4–8 digits) |
| `-name` | hostname | Device name shown to peers |
| `-data` | user config dir `lansync` | State directory for PIN, TLS CA and leaf certificate |

The PIN is remembered between restarts so paired devices keep working. Rotate it from the host UI (see below); `-pin` only overrides the saved value for that run, and deleting the `pin` file makes the next start generate and save a new one.

## Room security (host only)

On the machine running the engine, a shield button appears in the header. It opens **Room security**:

- **Current PIN** — hidden by default, with Show/Hide and Copy.
- **CA SHA-256 fingerprint** — the certificate fingerprint to compare on other devices.
- **Rotate PIN** — asks for confirmation, then generates a new random 6-digit PIN, saves it atomically to the data directory, invalidates the old PIN and pairing token, disconnects every peer, and shows the new PIN and a fresh QR code. Peers must join again with the new PIN or QR. The new PIN survives a host restart. The PIN is never written to logs.

The button and endpoint are host-only. `POST /api/room/rotate-pin` rejects non-local requests and cross-origin browser requests, and a failed write leaves the old PIN active.

Data directory contents (`pin`, `tls/ca.pem`, `tls/ca.key`, `tls/cert.pem`, `tls/key.pem`):

| OS | Default data directory |
| :--- | :--- |
| Windows | `%AppData%\lansync` |
| macOS | `~/Library/Application Support/lansync` |
| Linux | `$XDG_CONFIG_HOME/lansync` or `~/.config/lansync` |

## Network requirements and troubleshooting

- All devices must be on the same subnet (same Wi-Fi / VLAN).
- Host firewall inbound: **UDP 53318** (multicast discovery to `239.255.77.77:53318`) and **TCP 8443** (HTTPS/WSS). If you changed `-https` or enabled `-http`, allow those TCP ports too (for example TCP 8080).
- Many guest, campus, hotel and office Wi-Fi networks enable **AP/client isolation**, separate guest VLANs or block multicast. Discovery and direct peer connections will then fail; that is the network policy, not a LAN-Sync bug.
- A browser without TLS or a device that cannot validate the local CA can use the `-http` port, but that transport is unencrypted and clipboard sync is disabled there (`insecure_transport`). File transfer still works but is not confidential on that port.

### Symptom: the host does not appear on the radar

Check in this order:

1. Both devices are on the same Wi-Fi SSID, not one on mobile data or a guest network.
2. Turn off any VPN on both devices for the test.
3. Compare IP addresses: both should be in the same subnet (for example `192.168.1.x`).
4. Allow LAN-Sync in the host firewall on **Private** networks only (commands below).
5. Open the host address manually from the other device's browser: `https://<host-ip>:8443`. A certificate warning is expected on first visit.
6. If the manual address also does not open, AP isolation is the likely cause (see below).
7. If the manual address opens but discovery does not, multicast is blocked but direct connections work: use **Pair device** (QR or link) or type the host IP manually.
8. If direct connections are blocked too, use a phone hotspot or a private router.

Windows firewall (run PowerShell as Administrator; adjust the port if you changed `-https`). Only open the **Private** profile, not Public:

```powershell
New-NetFirewallRule -DisplayName "LAN-Sync discovery" -Direction Inbound -Profile Private -Protocol UDP -LocalPort 53318 -Action Allow
New-NetFirewallRule -DisplayName "LAN-Sync HTTPS" -Direction Inbound -Profile Private -Protocol TCP -LocalPort 8443 -Action Allow
```

On macOS/Linux, allow incoming UDP 53318 and TCP 8443 in the firewall for the local network. A quick check from another device is `https://<host-ip>:8443/api/health` (the browser will warn about the certificate; on a terminal use `curl -k https://<host-ip>:8443/api/health`).

### Discovery fails vs. direct connections fail

| Situation | What it means | What to do |
| :--- | :--- | :--- |
| Host missing from radar, but QR/manual IP opens | Multicast UDP is blocked, direct TCP works | Use QR pairing link or open `https://<host-ip>:8443` and enter the PIN |
| Neither discovery nor manual IP opens | AP/client isolation or different subnets | Use a phone hotspot or a private router; ask the network admin to allow local client-to-client traffic if allowed |
| Host works on the host itself only | Host firewall blocking inbound, or wrong network profile | Allow UDP 53318 + TCP 8443 on Private profile only |

On a guest/campus/router network you do not own, do not disable router security or isolation. Host a hotspot from a phone or laptop, or use a network without client isolation. Discovery status is printed in the host banner; if it says discovery is off, only browsers on the host itself can join until UDP 53318 is reachable.

## CA fingerprint verification

LAN-Sync creates a local root CA (`LAN-Sync Root CA`) and a leaf certificate (`LAN-Sync`) on first run. The leaf certificate covers `localhost`, loopback and the host's local IP addresses. Browsers will show a certificate warning until the CA is trusted, because the CA is not in any public trust store.

The host banner and the host **Room security** dialog show the CA certificate's SHA-256 fingerprint (hex, 64 characters; grouped in 8s in the UI). It is also available at `/api/ca-fingerprint`, and the CA certificate itself (not secret) is at `/api/ca.crt` (host-only download). The same value can be computed from `ca.pem` with:

```bash
openssl x509 -in ca.pem -noout -fingerprint -sha256
```

Ignore colons and letter case when comparing.

### Rules

- Compare the **entire** fingerprint, not only the first or last few characters.
- Only trust a CA when the fingerprint on the device matches the fingerprint shown on your host exactly.
- If the fingerprint changes without you regenerating the CA, stop and investigate before continuing.
- Do not install a CA downloaded from a random link, chat message or another person's host.
- Do not just click through a certificate warning if you have not verified the fingerprint.

### Platform guides

- **Chrome / Edge on Windows**: download `ca.crt` from the host (`/api/ca.crt`) and inspect it first (`certutil -dump ca.crt` shows the SHA-256 cert hash; compare with the host banner). Then double-click `ca.crt` → **Install Certificate** → choose Current User or Local Machine → place it in **Trusted Root Certification Authorities**. Restart the browser. Remove it with `certmgr.msc` → Trusted Root Certification Authorities → `LAN-Sync Root CA` → Delete.
- **Chrome on Android**: copy `ca.crt` to the phone, then Settings → Security → Encryption & credentials → Install a certificate → CA certificate. Compare the fingerprint in the certificate details/preview before confirming. Remove it later under Trusted credentials → User → `LAN-Sync Root CA` → Remove. Menu names vary by manufacturer.
- **Safari on iPhone/iPad**: copy `ca.crt` to the device and open it, then Settings → Profile Downloaded → Install. Next go to Settings → General → About → Certificate Trust Settings and enable full trust for `LAN-Sync Root CA`. If the install screen does not show SHA-256, verify the same `ca.pem` with `openssl` on a trusted desktop first. Remove the profile under Settings → General → VPN & Device Management, then disable its trust.
- **Safari / Chrome on macOS**: open `ca.pem` in Keychain Access, add it to the login or System keychain, open the certificate and set **Always Trust** for SSL. Compare the fingerprint in the certificate details or with `openssl` first. Remove it from the same keychain.
- **Firefox**: Settings → Privacy & Security → Certificates → View Certificates → Authorities → Import `ca.pem`, tick **Trust this CA to identify websites**, and view the certificate fingerprint before confirming. Remove it from Authorities → Delete.
- **Smart TV / legacy browsers**: many Smart TV browsers cannot install a user CA and have limited WebRTC/file support. Expect certificate warnings or missing features there. The `-http` fallback is unencrypted (clipboard disabled) and should only be used on a LAN you trust. Smart TV and Windows XP/7 are not yet verified end-to-end; see the roadmap.

### Risk of installing a root CA

Installing a root CA is a serious trust decision: anyone who obtains the CA private key (`tls/ca.key`) can create certificates that your trusting device accepts for other websites, enabling man-in-the-middle attacks. Therefore:

- Only trust a CA generated by a host you own and control.
- Never share `ca.key`; keep the data directory private and back it up only on trusted media.
- Prefer installing the CA only in the browser/profile you use for LAN-Sync when possible.
- Remove the CA from devices when LAN-Sync is no longer used.
- If a host is lost, sold or its CA key may have leaked, regenerate the CA (below) and remove the old one from every device.

### Regenerate the CA

Stop the host, delete the `tls` directory from the data directory, and start the host again. A new CA, leaf certificate and fingerprint are generated. The old CA must be removed from every device and the new `ca.crt` installed there. Changing the CA does not rotate the room PIN; peers will see the new certificate warning and should verify the new fingerprint from the host banner. To fix only a mistyped/reissued leaf certificate while keeping the same CA, delete `tls/cert.pem` and `tls/key.pem` instead.

## Development, CI and releases

- **CI** (`.github/workflows/ci.yml`) runs on pushes to `main` and pull requests: `gofmt`, `go vet`, `go test ./...` on Ubuntu, Windows and macOS, `go test -race ./...` on Ubuntu, then `npm ci`, `tsc --noEmit`, the Vite build and an embedded Go build.
- **Releases** (`.github/workflows/release.yml`) run on tags like `v0.2.0`. A verify job runs first; if it passes, six binaries (Windows amd64/arm64, macOS amd64/arm64, Linux amd64/arm64) are cross-compiled with the tag version injected via `-ldflags`, `checksums.txt` is generated, and a GitHub Release is published with generated release notes.
- **Dependabot** checks Go modules, npm packages and GitHub Actions weekly.

To publish a release:

```bash
git tag v0.2.0
git push origin v0.2.0
```

## Security model

- **Room PIN**: 4–8 digits (random 6 digits by default), CSPRNG. Failed joins are rate-limited per IP and globally with a 15-minute lockout. The PIN is saved with 0600 permissions where supported.
- **PIN rotation**: host UI or `POST /api/room/rotate-pin` (host-only, origin-checked). Writes the new PIN atomically before switching in memory, invalidates the pair token and disconnects every peer. A failed write keeps the old PIN active.
- **Pair token**: 128-bit random, valid 5 minutes, single use. Generated only on the host machine (`/api/pair`).
- **Discovery**: UDP multicast announces device name, IP and port only. No room hash or PIN-derived value is broadcast, so a captured packet cannot be brute-forced offline to recover the PIN.
- **TLS**: the engine creates a local root CA and a leaf certificate at first run. `/api/ca-fingerprint` exposes the CA certificate's DER SHA-256. JS clients cannot intercept the TLS handshake to pin it automatically; compare the fingerprint from the banner or host **Room security** dialog before trusting.
- **Local-only endpoints**: `/api/room`, `/api/pair`, `/api/ca.crt` and `POST /api/room/rotate-pin` accept requests from the host machine only, detected by source IP matching a local interface. That assumes no NAT/proxy in front of the engine; behind a proxy, restrict access to loopback.
- **HTTP fallback**: transport is unencrypted. Clipboard sync is refused by both the UI and the engine (`insecure_transport`); file transfer still works and is not confidential.
- **Incoming files**: transfers wait for receiver approval (60 s timeout), and the sender does not start until accepted.
- **File size**: Chromium browsers stream to disk via the File System Access API. Other browsers buffer in memory and are capped at 500 MB for incoming files.

## Status and roadmap

Shipped:

- Go engine: UDP discovery, HTTPS, local CA, WebSocket signaling and clipboard room.
- Web client: device radar, QR/PIN pairing, one-time pair tokens, clipboard sync over WSS.
- WebRTC file transfer: 64 KB chunks, backpressure, stall watchdog, SHA-256 verification, receiver approval.
- Disk streaming on Chromium; 500 MB memory cap with warning elsewhere.
- Host-only **Room security**: PIN rotation from the UI (persisted, peers disconnected, old pairing invalidated) and CA fingerprint display.
- CI on Linux/Windows/macOS, tag-driven release workflow with checksums, and Dependabot.

Planned / not yet built or verified:

- Resume for interrupted transfers, multi-file queue and folder transfer.
- Transfer and missed-clipboard history; per-peer rate limits.
- Native Android client (Kotlin + Jetpack Compose, Share Sheet, background sync).
- End-to-end testing on real Smart TV and Windows XP/7 devices; recorded device test matrix.
- Additional host settings UI.

## License

[MIT](LICENSE)
