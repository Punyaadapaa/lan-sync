package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/lansync/core-engine/internal/security"
)

func TestHealth(t *testing.T) {
	_, srv := testEngine(t)

	res, err := srv.Client().Get(srv.URL + "/api/health")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("status %d", res.StatusCode)
	}

	var body struct {
		Status  string `json:"status"`
		Version string `json:"version"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Status != "ok" || body.Version != "test" {
		t.Fatalf("unexpected body: %+v", body)
	}
}

func TestRoomPinOnLoopback(t *testing.T) {
	_, srv := testEngine(t)

	res, err := srv.Client().Get(srv.URL + "/api/room")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer res.Body.Close()

	var body struct {
		Pin string `json:"pin"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Pin != testPin {
		t.Fatalf("pin = %q, want %q", body.Pin, testPin)
	}
}

func TestRoomPinHiddenFromNetwork(t *testing.T) {
	engine, _ := testEngine(t)

	req := httptest.NewRequest(http.MethodGet, "/api/room", nil)
	req.RemoteAddr = "203.0.113.9:51000"
	rec := httptest.NewRecorder()
	engine.Handler().ServeHTTP(rec, req)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("status %d, want 403", rec.Code)
	}
	if strings.Contains(rec.Body.String(), testPin) {
		t.Fatal("response leaked the PIN")
	}
}

func TestIsLocalRequest(t *testing.T) {
	cases := map[string]bool{
		"127.0.0.1:5000":  true,
		"[::1]:5000":      true,
		"192.0.2.10:5000": false,
		"garbage":         false,
		"":                false,
	}
	for remote, want := range cases {
		req := httptest.NewRequest(http.MethodGet, "/api/room", nil)
		req.RemoteAddr = remote
		if got := isLocalRequest(req); got != want {
			t.Errorf("isLocalRequest(%q) = %v, want %v", remote, got, want)
		}
	}
}

func TestPeersEndpoint(t *testing.T) {
	_, srv := testEngine(t)
	phone := dialWS(t, srv)
	phone.hello(t, "phone", "Phone")

	res, err := srv.Client().Get(srv.URL + "/api/peers")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer res.Body.Close()

	var body struct {
		Self  peerInfo   `json:"self"`
		Peers []peerInfo `json:"peers"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Self.ID != "host" {
		t.Fatalf("self = %+v", body.Self)
	}
	if len(body.Peers) != 1 || body.Peers[0].ID != "phone" || body.Peers[0].Source != "browser" {
		t.Fatalf("peers = %+v", body.Peers)
	}
}

func TestStaticClientIsServed(t *testing.T) {
	_, srv := testEngine(t)

	res, err := srv.Client().Get(srv.URL + "/")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer res.Body.Close()

	body, _ := io.ReadAll(res.Body)
	if !strings.Contains(string(body), "LAN-Sync") {
		t.Fatalf("unexpected index body: %q", body)
	}
}

func TestFallbackPageWhenClientIsNotBuilt(t *testing.T) {
	engine := New(Config{
		Pin:      testPin,
		RoomHash: security.RoomHash(testPin),
		Name:     "Host",
		PeerID:   "host",
		Version:  "test",
		Web:      fstest.MapFS{},
	})

	rec := httptest.NewRecorder()
	engine.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "make build-web") {
		t.Fatalf("fallback page missing build hint: %q", rec.Body.String())
	}
}

func TestPairTokenIsSingleUse(t *testing.T) {
	_, srv := testEngine(t)

	res, err := srv.Client().Get(srv.URL + "/api/pair")
	if err != nil {
		t.Fatalf("get pair: %v", err)
	}
	defer res.Body.Close()
	var issued struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(res.Body).Decode(&issued); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(issued.Token) != 32 {
		t.Fatalf("token = %q, want 32 hex chars", issued.Token)
	}

	first := dialWS(t, srv)
	first.write(t, inbound{Type: "hello", Pair: issued.Token, PeerID: "a", Name: "A", Kind: "browser"})
	if msg := first.read(t); msg.Type != "welcome" {
		t.Fatalf("first pair join: %+v", msg)
	}

	second := dialWS(t, srv)
	second.write(t, inbound{Type: "hello", Pair: issued.Token, PeerID: "b", Name: "B", Kind: "browser"})
	if msg := second.read(t); msg.Type != "error" || msg.Code != "bad_room" {
		t.Fatalf("reused token: %+v", msg)
	}
}
