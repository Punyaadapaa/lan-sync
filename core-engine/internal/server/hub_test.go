package server

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"net"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"

	"github.com/lansync/core-engine/internal/security"
)

const testPin = "4829"

func testEngine(t *testing.T) (*Engine, *httptest.Server) {
	t.Helper()
	pairToken, err := security.GeneratePairToken(testPin)
	if err != nil {
		t.Fatal(err)
	}
	engine := New(Config{
		Pin:       testPin,
		RoomHash:  security.RoomHash(testPin),
		PinFile:   filepath.Join(t.TempDir(), "pin"),
		Name:      "Host",
		PeerID:    "host",
		Kind:      "host",
		Version:   "test",
		PairToken: pairToken,
		Web: fstest.MapFS{
			"index.html": &fstest.MapFile{Data: []byte("<!doctype html><title>LAN-Sync</title>")},
		},
	})
	srv := httptest.NewTLSServer(engine.Handler())
	t.Cleanup(func() {
		srv.Close()
		engine.Close()
	})
	return engine, srv
}

// testClient is the browser side of the socket, and satisfies io.ReadWriter
// so the gobwas helpers can answer control frames.
type testClient struct {
	conn net.Conn
	r    *bufio.Reader
}

func (c *testClient) Read(p []byte) (int, error)  { return c.r.Read(p) }
func (c *testClient) Write(p []byte) (int, error) { return c.conn.Write(p) }

func dialWS(t *testing.T, srv *httptest.Server) *testClient {
	t.Helper()
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"
	d := ws.Dialer{TLSConfig: &tls.Config{InsecureSkipVerify: true}}
	conn, r, _, err := d.Dial(context.Background(), url)
	if err != nil {
		t.Fatalf("dial %s: %v", url, err)
	}
	if r == nil {
		// gobwas returns no reader when the server wrote no bytes after the
		// handshake, which is the normal case.
		r = bufio.NewReader(conn)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return &testClient{conn: conn, r: r}
}

func (c *testClient) write(t *testing.T, msg any) {
	t.Helper()
	b, err := json.Marshal(msg)
	if err != nil {
		t.Fatal(err)
	}
	if err := wsutil.WriteClientText(c.conn, b); err != nil {
		t.Fatalf("write: %v", err)
	}
}

func (c *testClient) read(t *testing.T) outbound {
	t.Helper()
	_ = c.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	b, err := wsutil.ReadServerText(c)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	var msg outbound
	if err := json.Unmarshal(b, &msg); err != nil {
		t.Fatalf("decode %q: %v", b, err)
	}
	return msg
}

func (c *testClient) hello(t *testing.T, id, name string) outbound {
	t.Helper()
	c.write(t, inbound{Type: "hello", Room: testPin, PeerID: id, Name: name, Kind: "browser"})
	return c.read(t)
}

func TestJoinClipboardSignalAndLeave(t *testing.T) {
	_, srv := testEngine(t)
	laptop := dialWS(t, srv)
	phone := dialWS(t, srv)

	welcome := laptop.hello(t, "laptop", "Laptop")
	if welcome.Type != "welcome" || welcome.Self == nil || welcome.Self.ID != "laptop" {
		t.Fatalf("unexpected welcome: %+v", welcome)
	}
	if len(welcome.Peers) != 0 {
		t.Fatalf("first peer saw %d peers in an empty room", len(welcome.Peers))
	}

	welcome = phone.hello(t, "phone", "Phone")
	if len(welcome.Peers) != 1 || welcome.Peers[0].ID != "laptop" {
		t.Fatalf("second peer did not see the first: %+v", welcome.Peers)
	}

	join := laptop.read(t)
	if join.Type != "peer_join" || join.Peer == nil || join.Peer.ID != "phone" {
		t.Fatalf("unexpected join notice: %+v", join)
	}

	laptop.write(t, inbound{Type: "clipboard", Text: "hello room"})
	clip := phone.read(t)
	if clip.Type != "clipboard" || clip.From != "laptop" || clip.Text != "hello room" || clip.At == 0 {
		t.Fatalf("unexpected clipboard: %+v", clip)
	}

	laptop.write(t, inbound{Type: "signal", To: "phone", Data: json.RawMessage(`{"sdp":"v=0"}`)})
	sig := phone.read(t)
	if sig.Type != "signal" || sig.From != "laptop" || !strings.Contains(string(sig.Data), `"v=0"`) {
		t.Fatalf("unexpected signal: %+v", sig)
	}

	_ = phone.conn.Close()
	leave := laptop.read(t)
	if leave.Type != "peer_leave" || leave.Peer == nil || leave.Peer.ID != "phone" {
		t.Fatalf("unexpected leave notice: %+v", leave)
	}
}

func TestClipboardIsNotEchoedToSender(t *testing.T) {
	_, srv := testEngine(t)
	laptop := dialWS(t, srv)
	laptop.hello(t, "laptop", "Laptop")

	laptop.write(t, inbound{Type: "clipboard", Text: "just me"})

	_ = laptop.conn.SetReadDeadline(time.Now().Add(250 * time.Millisecond))
	if b, err := wsutil.ReadServerText(laptop); err == nil {
		t.Fatalf("sender received its own clipboard: %q", b)
	}
}

func TestBadRoomCanRetry(t *testing.T) {
	_, srv := testEngine(t)
	c := dialWS(t, srv)

	c.write(t, inbound{Type: "hello", Room: "0000", PeerID: "phone", Name: "Phone"})
	if msg := c.read(t); msg.Type != "error" || msg.Code != "bad_room" {
		t.Fatalf("expected bad_room, got %+v", msg)
	}

	if welcome := c.hello(t, "phone", "Phone"); welcome.Type != "welcome" {
		t.Fatalf("retry with the right PIN failed: %+v", welcome)
	}
}

func TestRoomHashIsAccepted(t *testing.T) {
	_, srv := testEngine(t)
	c := dialWS(t, srv)

	c.write(t, inbound{
		Type:   "hello",
		Room:   security.RoomHash(testPin),
		PeerID: "phone",
		Name:   "Phone",
	})
	if msg := c.read(t); msg.Type != "welcome" {
		t.Fatalf("room hash was rejected: %+v", msg)
	}
}

func TestJoinAttemptsAreLimited(t *testing.T) {
	_, srv := testEngine(t)
	c := dialWS(t, srv)

	for i := 0; i < joinAttempts; i++ {
		c.write(t, inbound{Type: "hello", Room: "0000", PeerID: "phone"})
		if msg := c.read(t); msg.Code != "bad_room" {
			t.Fatalf("attempt %d: %+v", i, msg)
		}
	}

	_ = c.conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if b, err := wsutil.ReadServerText(c); err == nil {
		t.Fatalf("socket stayed open after %d failures: %q", joinAttempts, b)
	}
}

func TestDuplicatePeerIDIsRejected(t *testing.T) {
	_, srv := testEngine(t)
	first := dialWS(t, srv)
	first.hello(t, "same", "Laptop")

	second := dialWS(t, srv)
	second.write(t, inbound{Type: "hello", Room: testPin, PeerID: "same", Name: "Phone"})
	if msg := second.read(t); msg.Code != "peer_exists" {
		t.Fatalf("expected peer_exists, got %+v", msg)
	}
}

func TestOversizedFrameIsRejected(t *testing.T) {
	_, srv := testEngine(t)
	c := dialWS(t, srv)
	c.hello(t, "phone", "Phone")

	// The server may close the socket mid-write over TLS; either outcome
	// (write error or read error) proves the oversized frame was rejected.
	if err := wsutil.WriteClientText(c.conn, []byte(strings.Repeat("x", maxMessage+1024))); err == nil {
		_ = c.conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		if b, err := wsutil.ReadServerText(c); err == nil {
			t.Fatalf("socket stayed open after an oversized frame: %q", b)
		}
	}
}

func TestOversizedClipboardIsRejected(t *testing.T) {
	_, srv := testEngine(t)
	c := dialWS(t, srv)
	c.hello(t, "phone", "Phone")

	c.write(t, inbound{Type: "clipboard", Text: strings.Repeat("x", clipboardLimit+1)})
	if msg := c.read(t); msg.Code != "too_large" {
		t.Fatalf("expected too_large, got %+v", msg)
	}
}

func TestSignalToUnknownPeerFails(t *testing.T) {
	_, srv := testEngine(t)
	c := dialWS(t, srv)
	c.hello(t, "phone", "Phone")

	c.write(t, inbound{Type: "signal", To: "ghost", Data: json.RawMessage(`{}`)})
	if msg := c.read(t); msg.Code != "no_peer" {
		t.Fatalf("expected no_peer, got %+v", msg)
	}
}

func TestInvalidPeerIDIsRejected(t *testing.T) {
	_, srv := testEngine(t)
	c := dialWS(t, srv)

	c.write(t, inbound{Type: "hello", Room: testPin, PeerID: "bad id!"})
	if msg := c.read(t); msg.Code != "bad_peer_id" {
		t.Fatalf("expected bad_peer_id, got %+v", msg)
	}
}
