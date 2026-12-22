// Package server is the LAN-Sync room: an HTTPS surface for the web client, a
// WebSocket that relays signaling and clipboard, and the peer list the radar
// draws.
package server

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gobwas/ws"

	"github.com/lansync/core-engine/internal/discovery"
	"github.com/lansync/core-engine/internal/lan"
	"github.com/lansync/core-engine/internal/security"
)

// Config is everything the engine needs to answer a request.
type Config struct {
	Pin           string
	RoomHash      string
	PinFile       string // where the PIN is persisted; required for rotation
	Name          string
	PeerID        string
	Kind          string
	Version       string
	Web           fs.FS
	Discovery     *discovery.Discovery
	PairToken     security.PairToken
	HTTPOnly      bool
	PrimaryIP     string
	CAFingerprint string
	CACertPath    string // filesystem path to ca.pem, for host-only download
}

// Engine holds one room for the lifetime of the process.
type Engine struct {
	cfg     Config
	hub     *hub
	started time.Time
	pinRL   *pinRateLimiter
	// roomMu guards pin, roomHash and the pair token. join holds it across
	// credential check and hub.add so a rotation cannot miss a racing join.
	rotateMu  sync.Mutex
	roomMu    sync.RWMutex
	pin       string
	roomHash  string
	pairToken security.PairToken
	pairUsed  bool
}

// New builds the engine. A nil Discovery is fine: browsers on this machine
// still work, only LAN peer discovery is off.
func New(cfg Config) *Engine {
	if cfg.Kind == "" {
		cfg.Kind = "host"
	}
	if cfg.RoomHash == "" && cfg.Pin != "" {
		cfg.RoomHash = security.RoomHash(cfg.Pin)
	}
	return &Engine{
		cfg:       cfg,
		hub:       newHub(),
		started:   time.Now(),
		pinRL:     newPinRateLimiter(),
		pin:       cfg.Pin,
		roomHash:  cfg.RoomHash,
		pairToken: cfg.PairToken,
	}
}

// Handler returns the full HTTP surface, ready for http.Server.
func (e *Engine) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", e.handleHealth)
	mux.HandleFunc("GET /api/room", e.handleRoom)
	mux.HandleFunc("POST /api/room/rotate-pin", e.handleRotatePin)
	mux.HandleFunc("GET /api/pair", e.handlePair)
	mux.HandleFunc("GET /api/ca-fingerprint", e.handleCAFingerprint)
	mux.HandleFunc("GET /api/ca.crt", e.handleCACert)
	mux.HandleFunc("GET /api/peers", e.handlePeers)
	mux.HandleFunc("/ws", e.handleWS)
	mux.Handle("/", clientHandler(e.cfg.Web))
	return securityHeaders(mux)
}

// clientHandler serves the embedded build, or a page explaining how to make
// one when the engine was compiled before `make build-web`.
func clientHandler(web fs.FS) http.Handler {
	if _, err := fs.Stat(web, "index.html"); err == nil {
		return http.FileServerFS(web)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.WriteString(w, notBuiltPage)
	})
}

const notBuiltPage = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>LAN-Sync</title>
    <style>
      :root { color-scheme: dark; }
      body {
        margin: 0; min-height: 100vh; display: grid; place-items: center;
        background: #0b0d14; color: #eef0f5;
        font-family: 'Segoe UI', system-ui, sans-serif;
      }
      main { max-width: 34rem; padding: 2rem; text-align: center; }
      h1 { font-size: 1.25rem; font-weight: 600; margin: 0 0 0.5rem; }
      p { color: #a3a9b8; font-size: 0.875rem; line-height: 1.6; margin: 0 0 1rem; }
      code {
        font-family: Consolas, ui-monospace, monospace;
        background: #1a1e28; border-radius: 6px; padding: 0.15rem 0.4rem;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Web client not built yet</h1>
      <p>
        This binary was compiled without the React bundle. Run
        <code>make build-web</code> (or <code>npm run build</code> in
        <code>web-client</code> and copy <code>dist</code> into
        <code>core-engine/web-dist</code>), then rebuild the engine.
      </p>
      <p>The API is already live: <code>/api/health</code>, <code>/api/peers</code>.</p>
    </main>
  </body>
</html>
`

// Close drops every attached client.
func (e *Engine) Close() {
	for _, p := range e.hub.list() {
		p.close()
	}
}

func (e *Engine) handleHealth(w http.ResponseWriter, r *http.Request) {
	lanPeers := 0
	if e.cfg.Discovery != nil {
		lanPeers = len(e.cfg.Discovery.Peers())
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":        "ok",
		"version":       e.cfg.Version,
		"uptimeSeconds": int(time.Since(e.started).Seconds()),
		"peers":         lanPeers + len(e.hub.list()),
	})
}

// handleRoom hands out the PIN only to the machine running the engine. A
// phone must be told the PIN by the person holding the host, which is the
// whole point of the room.
func (e *Engine) handleRoom(w http.ResponseWriter, r *http.Request) {
	if !isLocalRequest(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "the room PIN is only readable on the host device",
		})
		return
	}
	e.roomMu.RLock()
	body := map[string]string{"pin": e.pin}
	if e.pairToken.Token != "" && !e.pairUsed {
		body["pair"] = e.pairToken.Token
	}
	e.roomMu.RUnlock()
	if ip := lan.PrimaryIPv4(); ip != nil {
		body["primary"] = ip.String()
	}
	writeJSON(w, http.StatusOK, body)
}

// handlePair issues a new one-time pairing token. Only accessible from the
// host machine (same machine running the engine).
func (e *Engine) handlePair(w http.ResponseWriter, r *http.Request) {
	if !isLocalRequest(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "pair tokens can only be generated on the host device",
		})
		return
	}
	e.rotateMu.Lock()
	defer e.rotateMu.Unlock()
	currentPin := e.currentPin()
	token, err := security.GeneratePairToken(currentPin)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not generate pair token"})
		return
	}
	e.roomMu.Lock()
	e.pairToken = token
	e.pairUsed = false
	e.roomMu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{
		"token": token.Token,
	})
}

// handleRotatePin replaces the room PIN on the host machine, invalidates the
// pair token and disconnects every peer so they must authenticate again.
func (e *Engine) handleRotatePin(w http.ResponseWriter, r *http.Request) {
	if !isLocalRequest(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "the room PIN can only be rotated on the host device",
		})
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" && !e.isAllowedOrigin(origin) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin not allowed"})
		return
	}
	if e.cfg.PinFile == "" {
		writeJSON(w, http.StatusInternalServerError, map[string]string{
			"error": "PIN file is not configured; the old PIN is still active",
		})
		return
	}

	e.rotateMu.Lock()
	defer e.rotateMu.Unlock()

	newPin, err := security.RandomPin()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not generate a new PIN"})
		return
	}
	// Persist first: a failed write leaves the old PIN active in memory.
	if err := security.SavePin(e.cfg.PinFile, newPin); err != nil {
		log.Printf("rotate pin: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{
			"error": "could not save the new PIN; the old PIN is still active",
		})
		return
	}

	e.roomMu.Lock()
	e.pin = newPin
	e.roomHash = security.RoomHash(newPin)
	e.pairToken = security.PairToken{}
	e.pairUsed = false
	// Disconnect inside the lock so no peer joining with the new PIN yet is hit.
	for _, p := range e.hub.list() {
		p.close()
	}
	e.roomMu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{"pin": newPin})
}

func (e *Engine) currentPin() string {
	e.roomMu.RLock()
	defer e.roomMu.RUnlock()
	return e.pin
}

// handleCAFingerprint returns the CA certificate's SHA-256 fingerprint.
// Public endpoint - no auth required, used by clients to verify server identity.
func (e *Engine) handleCAFingerprint(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{
		"fingerprint": e.cfg.CAFingerprint,
	})
}

// handleCACert returns the full CA certificate (PEM) for manual installation.
// Host-only access.
func (e *Engine) handleCACert(w http.ResponseWriter, r *http.Request) {
	if !isLocalRequest(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "CA certificate is only downloadable on the host device",
		})
		return
	}
	if e.cfg.CACertPath == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{
			"error": "CA certificate not found",
		})
		return
	}
	pemData, err := os.ReadFile(e.cfg.CACertPath)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{
			"error": "CA certificate not found",
		})
		return
	}
	w.Header().Set("Content-Type", "application/x-pem-file")
	w.Header().Set("Content-Disposition", "attachment; filename=ca.crt")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pemData)
}

func (e *Engine) handlePeers(w http.ResponseWriter, r *http.Request) {
	self := peerInfo{ID: e.cfg.PeerID, Name: e.cfg.Name, Kind: e.cfg.Kind}

	peers := make([]peerInfo, 0, 8)
	if e.cfg.Discovery != nil {
		for _, p := range e.cfg.Discovery.Peers() {
			peers = append(peers, peerInfo{ID: p.ID, Name: p.Name, Kind: p.Kind, Addr: p.Addr, Source: "lan"})
		}
	}
	for _, p := range e.hub.infos() {
		peers = append(peers, p)
	}

	writeJSON(w, http.StatusOK, struct {
		Self  peerInfo   `json:"self"`
		Peers []peerInfo `json:"peers"`
	}{Self: self, Peers: peers})
}

func (e *Engine) handleWS(w http.ResponseWriter, r *http.Request) {
	// Origin check: reject cross-origin requests (except same-origin or localhost).
	origin := r.Header.Get("Origin")
	if origin != "" {
		if !e.isAllowedOrigin(origin) {
			log.Printf("ws rejected: origin %q not allowed", origin)
			http.Error(w, "Origin not allowed", http.StatusForbidden)
			return
		}
	}

	// Host check: reject requests to unexpected Host headers (DNS rebinding defense).
	host := r.Host
	if !e.isAllowedHost(host) {
		log.Printf("ws rejected: host %q not allowed", host)
		http.Error(w, "Host not allowed", http.StatusForbidden)
		return
	}

	conn, rw, _, err := ws.UpgradeHTTP(r, w)
	if err != nil {
		return
	}

	p := newPeer(conn, rw, r.RemoteAddr, r.TLS != nil)
	joined := false
	defer func() {
		if joined {
			e.hub.remove(p)
			info := p.info()
			b, _ := json.Marshal(outbound{Type: "peer_leave", Peer: &info})
			e.hub.broadcast(p, b)
		}
		p.close()
	}()

	if err := e.join(p); err != nil {
		return
	}
	joined = true

	go p.writeLoop()
	e.readLoop(p)
}

// isAllowedOrigin returns true if the Origin header is acceptable.
// Same-origin, localhost, and our own LAN IPs are allowed.
func (e *Engine) isAllowedOrigin(origin string) bool {
	// Normalize origin (remove trailing slash)
	origin = strings.TrimSuffix(origin, "/")

	// Allow same-origin
	if origin == "https://"+e.cfg.PrimaryIP+":8443" || origin == "http://"+e.cfg.PrimaryIP+":8080" {
		return true
	}

	// Allow localhost origins
	if strings.HasPrefix(origin, "https://localhost:") ||
		strings.HasPrefix(origin, "http://localhost:") ||
		strings.HasPrefix(origin, "https://127.0.0.1:") ||
		strings.HasPrefix(origin, "http://127.0.0.1:") ||
		strings.HasPrefix(origin, "https://[::1]:") ||
		strings.HasPrefix(origin, "http://[::1]:") {
		return true
	}

	// Allow our LAN IPs
	for _, ip := range lan.LocalIPv4s() {
		if strings.HasPrefix(origin, "https://"+ip.String()+":") ||
			strings.HasPrefix(origin, "http://"+ip.String()+":") {
			return true
		}
	}

	return false
}

// isAllowedHost returns true if the Host header is acceptable.
// Localhost and our LAN IPs are allowed.
func (e *Engine) isAllowedHost(host string) bool {
	host, _, _ = net.SplitHostPort(host)

	// localhost
	if host == "localhost" || host == "127.0.0.1" || host == "[::1]" || host == "::1" {
		return true
	}

	// Our LAN IPs
	for _, ip := range lan.LocalIPv4s() {
		if ip.String() == host {
			return true
		}
	}

	// Our primary IP
	if e.cfg.PrimaryIP != "" && host == e.cfg.PrimaryIP {
		return true
	}

	return false
}

// join reads hellos until one is acceptable. Nothing is written through the
// queue yet: no writer goroutine exists, so handshake replies go out inline.
func (e *Engine) join(p *peer) error {
	_ = p.conn.SetReadDeadline(time.Now().Add(helloTimeout))

	clientIP := p.addr
	if host, _, err := net.SplitHostPort(p.addr); err == nil {
		clientIP = host
	}

	for attempt := 0; attempt < joinAttempts; {
		msg, err := readMessage(p)
		if err != nil {
			return err
		}
		if msg.Type == "" {
			continue
		}
		if msg.Type != "hello" {
			attempt++
			p.writeInline(errorMessage("expected_hello", `the first message must be {"type":"hello"}`))
			continue
		}

		// Check rate limit for PIN-based joins (not for pair tokens)
		usedPair := msg.Pair != ""
		if !usedPair {
			if !e.pinRL.allow(clientIP) {
				p.writeInline(errorMessage("rate_limited", "too many PIN attempts, try again later"))
				attempt++
				continue
			}
		}

		// Hold roomMu from credential check through hub.add so a PIN rotation
		// cannot finish between the two and leave a peer joined with old creds.
		e.roomMu.Lock()
		if !e.checkRoomLocked(msg.Room, msg.Pair) {
			e.roomMu.Unlock()
			attempt++
			if msg.Pair == "" {
				e.pinRL.recordFailure(clientIP)
			}
			p.writeInline(errorMessage("bad_room", "room PIN or pair token does not match"))
			continue
		}
		if !validPeerID(msg.PeerID) {
			e.roomMu.Unlock()
			attempt++
			p.writeInline(errorMessage("bad_peer_id", "peerId must be 1-64 characters of a-z, A-Z, 0-9, - or _"))
			continue
		}

		p.id = msg.PeerID
		p.name = cleanName(msg.Name)
		p.kind = normalizeKind(msg.Kind)
		p.deviceID = cleanDeviceID(msg.DeviceID)
		p.caps = cleanCaps(msg.Caps)
		p.proto = msg.Protocol

		if err := e.hub.add(p); err != nil {
			e.roomMu.Unlock()
			attempt++
			p.writeInline(errorMessage("peer_exists", "another device already uses that id"))
			continue
		}
		e.roomMu.Unlock()

		_ = p.conn.SetReadDeadline(time.Time{})

		self := p.info()
		others := make([]peerInfo, 0, 8)
		for _, other := range e.hub.infos() {
			if other.ID != self.ID {
				others = append(others, other)
			}
		}
		p.sendJSON(outbound{Type: "welcome", Self: &self, Peers: others})

		join, _ := json.Marshal(outbound{Type: "peer_join", Peer: &self})
		e.hub.broadcast(p, join)
		return nil
	}
	return errors.New("too many join attempts")
}

func (e *Engine) readLoop(p *peer) {
	for {
		msg, err := readMessage(p)
		if err != nil {
			if !errors.Is(err, io.EOF) && !errors.Is(err, net.ErrClosed) {
				log.Printf("ws %s: %v", p.id, err)
			}
			return
		}
		if msg.Type == "" {
			continue
		}

		switch msg.Type {
		case "clipboard":
			if !p.secure {
				p.sendJSON(errorMessage("insecure_transport", "clipboard is disabled over plain HTTP; use HTTPS"))
				continue
			}
			if len(msg.Text) == 0 {
				continue
			}
			if len(msg.Text) > clipboardLimit {
				p.sendJSON(errorMessage("too_large", "clipboard text exceeds 32 KiB"))
				continue
			}
			b, _ := json.Marshal(outbound{
				Type: "clipboard",
				From: p.id,
				Text: msg.Text,
				At:   time.Now().UnixMilli(),
			})
			e.hub.broadcast(p, b)

		case "signal":
			if len(msg.Data) == 0 || len(msg.Data) > signalLimit {
				p.sendJSON(errorMessage("bad_signal", "signal payload missing or larger than 64 KiB"))
				continue
			}
			target := e.hub.get(msg.To)
			if target == nil {
				p.sendJSON(errorMessage("no_peer", "that device is no longer in the room"))
				continue
			}
			b, _ := json.Marshal(outbound{Type: "signal", From: p.id, Data: msg.Data})
			target.send(b)

		case "ping":
			p.sendJSON(outbound{Type: "pong", At: time.Now().UnixMilli()})
		}
	}
}

// checkRoomLocked compares hello credentials. Caller must hold roomMu for
// writing because a successful pair token consumes it.
func (e *Engine) checkRoomLocked(room, pair string) bool {
	if pair != "" {
		if e.pairUsed {
			return false
		}
		incoming := security.PairToken{Token: pair, Room: e.pin}
		if security.ValidatePairToken(e.pairToken, incoming) {
			e.pairUsed = true
			return true
		}
		return false
	}

	room = strings.TrimSpace(room)
	if room == "" {
		return false
	}
	if pin, err := security.NormalizePin(room); err == nil {
		room = security.RoomHash(pin)
	}
	return subtle.ConstantTimeCompare([]byte(strings.ToLower(room)), []byte(e.roomHash)) == 1
}

// isLocalRequest reports whether the request came from a local interface IP.
// Assumes no NAT/proxy in front of the engine that would rewrite remote
// traffic to look local; on a home LAN that holds, behind a proxy use loopback.
// through loopback or through one of its own interface addresses.
func isLocalRequest(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	if ip.IsLoopback() {
		return true
	}
	for _, local := range lan.LocalIPv4s() {
		if local.Equal(ip) {
			return true
		}
	}
	return false
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

// --- PIN Rate Limiter ------------------------------------------------------

// pinRateLimiter tracks failed PIN attempts per IP and globally.
type pinRateLimiter struct {
	mu              sync.Mutex
	byIP            map[string]*ipRateState
	globalFailures  int
	globalLockUntil time.Time
}

// ipRateState holds per-IP attempt tracking.
type ipRateState struct {
	attempts    int
	windowStart time.Time
	lockedUntil time.Time
}

const (
	pinRateLimitWindow   = time.Minute
	pinRateLimitMax      = 10 // max attempts per window
	pinGlobalMaxFailures = 20 // global failures before lockout
	pinLockoutDuration   = 15 * time.Minute
)

func newPinRateLimiter() *pinRateLimiter {
	return &pinRateLimiter{
		byIP: make(map[string]*ipRateState),
	}
}

// allow returns true if the IP is allowed to attempt a PIN join.
func (r *pinRateLimiter) allow(ip string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	// Check global lockout
	if time.Now().Before(r.globalLockUntil) {
		return false
	}
	// A finished lockout starts with a clean global count, otherwise the next
	// single failure would re-lock the room immediately.
	if !r.globalLockUntil.IsZero() {
		r.globalLockUntil = time.Time{}
		r.globalFailures = 0
	}

	state, ok := r.byIP[ip]
	if !ok {
		return true
	}

	// Check IP lockout
	if time.Now().Before(state.lockedUntil) {
		return false
	}

	// Reset window if expired
	if time.Since(state.windowStart) > pinRateLimitWindow {
		state.attempts = 0
		state.windowStart = time.Now()
	}

	return state.attempts < pinRateLimitMax
}

// recordFailure records a failed PIN attempt for the IP.
func (r *pinRateLimiter) recordFailure(ip string) {
	r.mu.Lock()
	defer r.mu.Unlock()

	now := time.Now()
	state, ok := r.byIP[ip]
	if !ok {
		state = &ipRateState{windowStart: now}
		r.byIP[ip] = state
	}

	// Reset window if expired
	if time.Since(state.windowStart) > pinRateLimitWindow {
		state.attempts = 0
		state.windowStart = now
	}

	state.attempts++

	// Lock IP if exceeded
	if state.attempts >= pinRateLimitMax {
		state.lockedUntil = now.Add(pinLockoutDuration)
	}

	// Track global failures
	r.globalFailures++
	if r.globalFailures >= pinGlobalMaxFailures {
		r.globalLockUntil = now.Add(pinLockoutDuration)
	}
}
