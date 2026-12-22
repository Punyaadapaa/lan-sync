# LAN-Sync

Transfer files and sync clipboard text between devices on the same Wi-Fi, with no account, no cloud relay and no internet connection. One machine runs the Go engine (the host); every other device joins from its browser by scanning the QR code or typing the room PIN. Files move directly between browsers over WebRTC DataChannel, and clipboard text syncs over the room WebSocket.

It sits between Pairdrop (zero-install browser pairing) and LocalSend (offline P2P): zero-install browser access for iPhone, Smart TV and legacy PCs, plus direct local transfers. Today the shipped client is the browser app embedded in the Go engine. A native Android client is planned, not built — see [Status and roadmap](#status-and-roadmap).

![Desktop UI](docs/design/lan-sync-v3-desktop-dark.png)

## Quick start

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

The banner prints the room PIN, LAN URLs, CA fingerprint and discovery status. Open the HTTPS URL on the host, then either:

- scan the QR code from **Pair** (one-time token, valid 5 minutes), or
- open `https://<host-ip>:8443` on the other device and enter the room PIN.

The first HTTPS visit shows a certificate warning because the engine generates its own local root CA. The CA fingerprint is printed in the banner and at `/api/ca-fingerprint`; `/api/ca.crt` (host-only) lets you install the CA on the host if you want to avoid the warning.

### Flags

| Flag | Default | Meaning |
| :--- | :--- | :--- |
| `-https` | `:8443` | HTTPS/WSS listen address; empty disables TLS |
| `-http` | empty | Plain HTTP fallback address, e.g. `:8080` (clipboard disabled, insecure) |
| `-pin` | generated once | Room PIN, 4–8 digits; generated PIN is saved under the data dir |
| `-name` | hostname | Device name shown to peers |
| `-data` | user config dir `lansync` | State directory for PIN, TLS CA and leaf certificate |

The PIN is remembered between restarts so paired devices keep working. To rotate it, restart with `-pin <new-pin>` or delete the `pin` file in the data directory.

## Network requirements

- All devices on the same subnet (same Wi-Fi / VLAN).
- Firewall inbound: **UDP 53318** (multicast discovery `239.255.77.77:53318`) and **TCP 8443** (HTTPS/WSS).
- Many guest, campus and hotel Wi-Fi networks enable AP/client isolation or block multicast. Discovery and direct peer connections will then fail; use a network without isolation, or host a hotspot from the laptop.
- Devices that cannot reach the host directly (or a browser without TLS) can use the `-http` port; clipboard is disabled there because text would travel in clear.

## Build from source

```bash
make build-web      # npm install + vite build, copies dist into core-engine/web-dist
make build-go       # go build -o lansync[.exe] ./cmd/lansync/
```

The web client is embedded with `go:embed`, so `build-web` must run before `build-go`. `make clean` removes the binary, `node_modules` and the embedded build output.

## Security model

- **Room PIN**: 4–8 digits (random 6 digits by default), CSPRNG. Failed joins are rate-limited per IP and globally with a 15-minute lockout.
- **Pair token**: 128-bit random, valid 5 minutes, single use. Generated only on the host machine (`/api/pair`).
- **Discovery**: UDP multicast announces device name, IP and port only. No room hash or PIN-derived value is broadcast, so a captured packet cannot be brute-forced offline to recover the PIN.
- **TLS**: the engine creates a local root CA and a leaf certificate at first run. `/api/ca-fingerprint` exposes the CA SPKI SHA-256. JS clients cannot intercept the TLS handshake to pin it automatically; compare the fingerprint from the banner if you need to verify identity.
- **Local-only endpoints**: `/api/room`, `/api/pair` and `/api/ca.crt` accept requests from the host machine only, detected by source IP matching a local interface. That assumes no NAT/proxy in front of the engine; behind a proxy, restrict access to loopback.
- **HTTP fallback**: transport is unencrypted. Clipboard sync is refused by both the UI and the engine (`insecure_transport`); file transfer still works and is not confidential.
- **Incoming files**: transfers wait for receiver approval (60 s timeout), and the sender does not start until accepted.
- **File size**: Chromium browsers stream to disk via the File System Access API. Other browsers buffer in memory and are capped at 500 MB for incoming files.

## Status and roadmap

Shipped:

- Go engine: UDP discovery, HTTPS, local CA, WebSocket signaling and clipboard room.
- Web client: device radar, QR/PIN pairing, one-time pair tokens, clipboard sync over WSS.
- WebRTC file transfer: 64 KB chunks, backpressure, stall watchdog, SHA-256 verification, receiver approval.
- Disk streaming on Chromium; 500 MB memory cap with warning elsewhere.

Planned / not yet built or verified:

- Native Android client (Kotlin + Jetpack Compose, Share Sheet, background sync).
- End-to-end testing on Smart TV and Windows XP/7 HTTP fallback.
- Resume for interrupted transfers.
- PIN rotation from the UI (currently flag or delete `pin` file).

## License

[MIT](LICENSE)
