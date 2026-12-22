package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gobwas/ws/wsutil"
)

func postRotate(t *testing.T, srv *httptest.Server) (*http.Response, string) {
	t.Helper()
	res, err := srv.Client().Post(srv.URL+"/api/room/rotate-pin", "application/json", nil)
	if err != nil {
		t.Fatalf("rotate: %v", err)
	}
	defer res.Body.Close()
	var body struct {
		Pin   string `json:"pin"`
		Error string `json:"error"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("decode rotate: %v", err)
	}
	return res, body.Pin
}

func TestRotatePinReplacesCredentialsAndKicksPeers(t *testing.T) {
	engine, srv := testEngine(t)

	phone := dialWS(t, srv)
	if msg := phone.hello(t, "phone", "Phone"); msg.Type != "welcome" {
		t.Fatalf("phone join: %+v", msg)
	}

	pairRes, err := srv.Client().Get(srv.URL + "/api/pair")
	if err != nil {
		t.Fatalf("get pair: %v", err)
	}
	var issued struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(pairRes.Body).Decode(&issued); err != nil {
		t.Fatalf("decode pair: %v", err)
	}
	pairRes.Body.Close()

	res, newPin := postRotate(t, srv)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("rotate status %d, want 200", res.StatusCode)
	}
	if len(newPin) != 6 {
		t.Fatalf("new PIN %q, want 6 digits", newPin)
	}

	filePin, err := os.ReadFile(engine.cfg.PinFile)
	if err != nil {
		t.Fatalf("read pin file: %v", err)
	}
	if strings.TrimSpace(string(filePin)) != newPin {
		t.Fatalf("pin file = %q, want %q", filePin, newPin)
	}

	// The already connected peer is disconnected.
	_ = phone.conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := wsutil.ReadServerText(phone); err == nil {
		t.Fatal("peer socket stayed open after rotation")
	}

	// Old PIN is rejected.
	oldPin := dialWS(t, srv)
	oldPin.write(t, inbound{Type: "hello", Room: testPin, PeerID: "old", Name: "Old", Kind: "browser"})
	if msg := oldPin.read(t); msg.Type != "error" || msg.Code != "bad_room" {
		t.Fatalf("old PIN join: %+v", msg)
	}

	// Old pair token is rejected.
	oldPair := dialWS(t, srv)
	oldPair.write(t, inbound{Type: "hello", Pair: issued.Token, PeerID: "oldpair", Name: "Old", Kind: "browser"})
	if msg := oldPair.read(t); msg.Type != "error" || msg.Code != "bad_room" {
		t.Fatalf("old pair join: %+v", msg)
	}

	// New PIN works.
	fresh := dialWS(t, srv)
	fresh.write(t, inbound{Type: "hello", Room: newPin, PeerID: "fresh", Name: "Fresh", Kind: "browser"})
	if msg := fresh.read(t); msg.Type != "welcome" {
		t.Fatalf("new PIN join: %+v", msg)
	}

	// A minted pair token after rotation works too.
	newPairRes, err := srv.Client().Get(srv.URL + "/api/pair")
	if err != nil {
		t.Fatalf("get new pair: %v", err)
	}
	var newIssued struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(newPairRes.Body).Decode(&newIssued); err != nil {
		t.Fatalf("decode new pair: %v", err)
	}
	newPairRes.Body.Close()
	pairPeer := dialWS(t, srv)
	pairPeer.write(t, inbound{Type: "hello", Pair: newIssued.Token, PeerID: "pair", Name: "Pair", Kind: "browser"})
	if msg := pairPeer.read(t); msg.Type != "welcome" {
		t.Fatalf("new pair join: %+v", msg)
	}

	// /api/room reports the new PIN on the host.
	roomRes, err := srv.Client().Get(srv.URL + "/api/room")
	if err != nil {
		t.Fatalf("get room: %v", err)
	}
	defer roomRes.Body.Close()
	var roomBody struct {
		Pin string `json:"pin"`
	}
	if err := json.NewDecoder(roomRes.Body).Decode(&roomBody); err != nil {
		t.Fatalf("decode room: %v", err)
	}
	if roomBody.Pin != newPin {
		t.Fatalf("/api/room pin = %q, want %q", roomBody.Pin, newPin)
	}
}

func TestRotatePinHostOnlyAndOriginChecked(t *testing.T) {
	engine, _ := testEngine(t)

	req := httptest.NewRequest(http.MethodPost, "/api/room/rotate-pin", nil)
	req.RemoteAddr = "203.0.113.9:51000"
	rec := httptest.NewRecorder()
	engine.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("remote rotate status %d, want 403", rec.Code)
	}

	evil := httptest.NewRequest(http.MethodPost, "/api/room/rotate-pin", nil)
	evil.RemoteAddr = "127.0.0.1:51000"
	evil.Header.Set("Origin", "https://evil.example")
	rec = httptest.NewRecorder()
	engine.Handler().ServeHTTP(rec, evil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-origin rotate status %d, want 403", rec.Code)
	}

	if engine.currentPin() != testPin {
		t.Fatalf("pin changed by rejected request")
	}
}

func TestRotatePinWriteFailureKeepsOldState(t *testing.T) {
	engine, srv := testEngine(t)
	blocker := filepath.Join(t.TempDir(), "blocker")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	engine.cfg.PinFile = filepath.Join(blocker, "pin")

	res, newPin := postRotate(t, srv)
	if res.StatusCode != http.StatusInternalServerError {
		t.Fatalf("rotate status %d, want 500", res.StatusCode)
	}
	if newPin != "" {
		t.Fatalf("failed rotate returned a pin %q", newPin)
	}
	if engine.currentPin() != testPin {
		t.Fatalf("pin changed after failed write: %q", engine.currentPin())
	}

	fresh := dialWS(t, srv)
	if msg := fresh.hello(t, "fresh", "Fresh"); msg.Type != "welcome" {
		t.Fatalf("old PIN should still work after failed rotation: %+v", msg)
	}
}
