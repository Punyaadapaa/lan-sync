package discovery

import (
	"encoding/json"
	"net"
	"testing"
	"time"
)

const testRoom = "room-a"

func newTestDiscovery() *Discovery {
	return New(testRoom, "self", "Host", "host", 8443)
}

func announcement(room, id, name, kind string, port int) []byte {
	b, err := json.Marshal(packet{V: packetVersion, Room: room, ID: id, Name: name, Kind: kind, Port: port})
	if err != nil {
		panic(err)
	}
	return b
}

func TestHandlePacketAddsPeer(t *testing.T) {
	d := newTestDiscovery()
	d.handlePacket(net.ParseIP("192.168.1.20"), announcement(testRoom, "peer-1", "Phone", "mobile", 8443))

	peers := d.Peers()
	if len(peers) != 1 {
		t.Fatalf("got %d peers, want 1", len(peers))
	}
	if peers[0].ID != "peer-1" || peers[0].Name != "Phone" || peers[0].Kind != "mobile" {
		t.Errorf("unexpected peer %+v", peers[0])
	}
	if peers[0].Addr != "192.168.1.20:8443" {
		t.Errorf("Addr = %q, want 192.168.1.20:8443", peers[0].Addr)
	}
}

func TestHandlePacketUpdatesLastSeen(t *testing.T) {
	d := newTestDiscovery()
	src := net.ParseIP("192.168.1.20")
	payload := announcement(testRoom, "peer-1", "Phone", "mobile", 8443)

	d.handlePacket(src, payload)
	first := d.Peers()[0].LastSeen

	time.Sleep(2 * time.Millisecond)
	d.handlePacket(src, payload)
	if !d.Peers()[0].LastSeen.After(first) {
		t.Fatal("repeated announcement did not refresh LastSeen")
	}
	if len(d.Peers()) != 1 {
		t.Fatalf("duplicate peer created a second entry")
	}
}

func TestHandlePacketRejectsJunk(t *testing.T) {
	good := net.ParseIP("192.168.1.20")
	cases := map[string]struct {
		src net.IP
		raw []byte
	}{
		"wrong room":    {good, announcement("room-b", "peer-1", "Phone", "mobile", 8443)},
		"own id":        {good, announcement(testRoom, "self", "Phone", "mobile", 8443)},
		"empty id":      {good, announcement(testRoom, "", "Phone", "mobile", 8443)},
		"bad kind":      {good, announcement(testRoom, "peer-1", "Phone", "toaster", 8443)},
		"bad port":      {good, announcement(testRoom, "peer-1", "Phone", "mobile", 0)},
		"long name":     {good, announcement(testRoom, "peer-1", string(make([]byte, 65)), "mobile", 8443)},
		"bad version":   {good, []byte(`{"v":99,"room":"room-a","id":"peer-1","port":8443,"kind":"mobile"}`)},
		"garbage":       {good, []byte(`{`)},
		"empty payload": {good, nil},
		"no source":     {nil, announcement(testRoom, "peer-1", "Phone", "mobile", 8443)},
	}

	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			d := newTestDiscovery()
			d.handlePacket(tc.src, tc.raw)
			if got := len(d.Peers()); got != 0 {
				t.Fatalf("accepted a bad packet: %d peers", got)
			}
		})
	}
}

func TestPruneDropsSilentPeers(t *testing.T) {
	d := newTestDiscovery()
	d.handlePacket(net.ParseIP("192.168.1.20"), announcement(testRoom, "peer-1", "Phone", "mobile", 8443))

	d.mu.Lock()
	peer := d.peers["peer-1"]
	peer.LastSeen = time.Now().Add(-peerTTL - time.Second)
	d.peers["peer-1"] = peer
	d.mu.Unlock()

	d.prune()
	if got := len(d.Peers()); got != 0 {
		t.Fatalf("silent peer survived: %d peers", got)
	}
}

func TestPeersAreSortedByName(t *testing.T) {
	d := newTestDiscovery()
	src := net.ParseIP("192.168.1.20")
	d.handlePacket(src, announcement(testRoom, "b", "Tablet", "mobile", 8443))
	d.handlePacket(src, announcement(testRoom, "a", "Laptop", "desktop", 8443))

	peers := d.Peers()
	if len(peers) != 2 || peers[0].Name != "Laptop" || peers[1].Name != "Tablet" {
		t.Fatalf("peers not sorted: %+v", peers)
	}
}
