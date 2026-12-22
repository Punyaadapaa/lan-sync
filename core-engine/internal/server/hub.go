package server

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"
)

const (
	// clipboardLimit keeps the room from becoming a file dump: clipboard text
	// is meant for short snippets, files go through the DataChannel.
	clipboardLimit = 32 * 1024
	// signalLimit bounds a single SDP/ICE payload.
	signalLimit = 64 * 1024
	// joinAttempts is how many hellos one socket may send before it is dropped.
	joinAttempts = 5
	// outQueue is enough for a burst of ICE candidates. A peer that cannot
	// drain it is disconnected rather than silently losing signaling.
	outQueue = 64
	// helloTimeout is the time a fresh socket has to identify itself.
	helloTimeout = 10 * time.Second
	// maxMessage bounds one inbound message. The largest legitimate payload is
	// an SDP signal (64 KiB) or a clip (32 KiB); without a cap one client could
	// make the engine buffer arbitrary memory.
	maxMessage = 256 * 1024
)

// peer is one browser or native client attached to the room.
type peer struct {
	conn net.Conn
	rw   *bufio.ReadWriter
	addr string
	// secure is true when the WebSocket arrived over TLS. Clipboard text is
	// refused on plain HTTP so it never crosses the LAN in the clear.
	secure bool

	id   string
	name string
	kind string

	deviceID string
	caps     []string
	proto    int

	out       chan []byte
	done      chan struct{}
	wmu       sync.Mutex
	closeOnce sync.Once
}

func newPeer(conn net.Conn, rw *bufio.ReadWriter, addr string, secure bool) *peer {
	return &peer{
		conn:   conn,
		rw:     rw,
		addr:   addr,
		secure: secure,
		out:    make(chan []byte, outQueue),
		done:   make(chan struct{}),
	}
}

func (p *peer) close() {
	p.closeOnce.Do(func() {
		close(p.done)
		_ = p.conn.Close()
	})
}

// send queues one already-encoded message. Never blocks the caller.
func (p *peer) send(b []byte) {
	select {
	case <-p.done:
	case p.out <- b:
	default:
		p.close()
	}
}

func (p *peer) sendJSON(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	p.send(b)
}

// writeFrame is the only place that writes a whole frame, so a pong reply
// cannot land between another frame's header and its payload.
func (p *peer) writeFrame(b []byte) error {
	p.wmu.Lock()
	defer p.wmu.Unlock()
	return wsutil.WriteServerText(p.conn, b)
}

// flushControl sends the pong replies gobwas buffered while reading.
func (p *peer) flushControl() {
	if p.rw.Writer.Buffered() == 0 {
		return
	}
	p.wmu.Lock()
	defer p.wmu.Unlock()
	_ = p.rw.Flush()
}

// writeInline writes before the writer goroutine exists, during the handshake.
func (p *peer) writeInline(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	_ = p.writeFrame(b)
}

func (p *peer) writeLoop() {
	defer p.conn.Close()
	for {
		select {
		case <-p.done:
			return
		case b := <-p.out:
			if err := p.writeFrame(b); err != nil {
				p.close()
				return
			}
		}
	}
}

// hub is the room registry. It only relays: file bytes never pass through it.
type hub struct {
	mu    sync.RWMutex
	peers map[string]*peer
}

func newHub() *hub {
	return &hub{peers: make(map[string]*peer)}
}

func (h *hub) add(p *peer) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, exists := h.peers[p.id]; exists {
		return fmt.Errorf("peer %q already in room", p.id)
	}
	h.peers[p.id] = p
	return nil
}

func (h *hub) remove(p *peer) {
	h.mu.Lock()
	if cur, ok := h.peers[p.id]; ok && cur == p {
		delete(h.peers, p.id)
	}
	h.mu.Unlock()
}

func (h *hub) get(id string) *peer {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.peers[id]
}

func (h *hub) list() []*peer {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := make([]*peer, 0, len(h.peers))
	for _, p := range h.peers {
		out = append(out, p)
	}
	return out
}

// broadcast sends to every peer except from. The peer list is snapshotted so
// a slow socket cannot hold the hub lock.
func (h *hub) broadcast(from *peer, b []byte) {
	for _, p := range h.list() {
		if p == from {
			continue
		}
		p.send(b)
	}
}

func (h *hub) infos() []peerInfo {
	list := h.list()
	out := make([]peerInfo, 0, len(list))
	for _, p := range list {
		out = append(out, p.info())
	}
	return out
}

func (p *peer) info() peerInfo {
	return peerInfo{
		ID:              p.id,
		Name:            p.name,
		Kind:            p.kind,
		Addr:            hostOnly(p.addr),
		Source:          "browser",
		DeviceID:        p.deviceID,
		Caps:            p.caps,
		ProtocolVersion: p.proto,
	}
}

func hostOnly(addr string) string {
	if host, _, err := net.SplitHostPort(addr); err == nil {
		return host
	}
	return addr
}

// --- wire protocol -------------------------------------------------------

type peerInfo struct {
	ID              string   `json:"id"`
	Name            string   `json:"name"`
	Kind            string   `json:"kind"`
	Addr            string   `json:"addr,omitempty"`
	Source          string   `json:"source,omitempty"`
	DeviceID        string   `json:"deviceId,omitempty"`
	Caps            []string `json:"caps,omitempty"`
	ProtocolVersion int      `json:"protocolVersion,omitempty"`
}

type inbound struct {
	Type     string          `json:"type"`
	Room     string          `json:"room,omitempty"`
	Pair     string          `json:"pair,omitempty"`
	PeerID   string          `json:"peerId,omitempty"`
	DeviceID string          `json:"deviceId,omitempty"`
	Caps     []string        `json:"caps,omitempty"`
	Protocol int             `json:"protocolVersion,omitempty"`
	Name     string          `json:"name,omitempty"`
	Kind     string          `json:"kind,omitempty"`
	To       string          `json:"to,omitempty"`
	Data     json.RawMessage `json:"data,omitempty"`
	Text     string          `json:"text,omitempty"`
}

type outbound struct {
	Type    string          `json:"type"`
	Self    *peerInfo       `json:"self,omitempty"`
	Peer    *peerInfo       `json:"peer,omitempty"`
	Peers   []peerInfo      `json:"peers,omitempty"`
	From    string          `json:"from,omitempty"`
	To      string          `json:"to,omitempty"`
	Text    string          `json:"text,omitempty"`
	At      int64           `json:"at,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
	Code    string          `json:"code,omitempty"`
	Message string          `json:"message,omitempty"`
}

func errorMessage(code, msg string) outbound {
	return outbound{Type: "error", Code: code, Message: msg}
}

func validPeerID(id string) bool {
	if len(id) == 0 || len(id) > 64 {
		return false
	}
	for _, r := range id {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
		default:
			return false
		}
	}
	return true
}

func cleanName(name string) string {
	name = strings.TrimSpace(name)
	name = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, name)
	if name == "" {
		return "Device"
	}
	if len(name) > 64 {
		name = name[:64]
	}
	return name
}

func normalizeKind(kind string) string {
	switch kind {
	case "host", "desktop", "mobile", "browser", "tv":
		return kind
	}
	return "browser"
}

// cleanDeviceID accepts the same alphabet as peer ids; an empty result means
// the peer is too old to announce a stable device id.
func cleanDeviceID(id string) string {
	if !validPeerID(id) {
		return ""
	}
	return id
}

// cleanCaps keeps only known capabilities so a peer cannot grow its welcome
// message without bound.
func cleanCaps(caps []string) []string {
	if len(caps) == 0 {
		return nil
	}
	known := map[string]bool{"resume": true, "batch": true, "folder": true}
	out := make([]string, 0, len(caps))
	seen := make(map[string]bool, len(caps))
	for _, c := range caps {
		if known[c] && !seen[c] {
			seen[c] = true
			out = append(out, c)
		}
		if len(out) >= 8 {
			break
		}
	}
	return out
}

// readMessage decodes one JSON frame from the client. Control frames are
// answered by gobwas into the buffered writer, so it is flushed here.
func readMessage(p *peer) (inbound, error) {
	control := wsutil.ControlFrameHandler(p.rw, ws.StateServerSide)
	rd := wsutil.Reader{
		Source:         p.rw,
		State:          ws.StateServerSide,
		CheckUTF8:      true,
		MaxFrameSize:   maxMessage,
		OnIntermediate: control,
	}

	var data []byte
	for {
		hdr, err := rd.NextFrame()
		if err != nil {
			p.flushControl()
			return inbound{}, err
		}
		if hdr.OpCode.IsControl() {
			if err := control(hdr, &rd); err != nil {
				p.flushControl()
				return inbound{}, err
			}
			continue
		}
		if hdr.OpCode&(ws.OpText|ws.OpBinary) == 0 {
			if err := rd.Discard(); err != nil {
				p.flushControl()
				return inbound{}, err
			}
			continue
		}

		// MaxFrameSize only bounds one frame; fragmented messages are capped here.
		data, err = io.ReadAll(io.LimitReader(&rd, maxMessage+1))
		p.flushControl()
		if err != nil {
			return inbound{}, err
		}
		if len(data) > maxMessage {
			return inbound{}, wsutil.ErrFrameTooLarge
		}
		break
	}

	var msg inbound
	if err := json.Unmarshal(data, &msg); err != nil {
		return inbound{}, fmt.Errorf("decode message: %w", err)
	}
	return msg, nil
}
