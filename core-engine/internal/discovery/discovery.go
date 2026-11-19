// Package discovery finds other LAN-Sync engines on the local network over
// UDP multicast. It announces this engine every two seconds and forgets a peer
// that has been silent for three intervals.
package discovery

import (
	"encoding/json"
	"fmt"
	"net"
	"sort"
	"sync"
	"time"

	"golang.org/x/net/ipv4"
)

const (
	// GroupAddr is the multicast group every engine joins.
	GroupAddr = "239.255.77.77"
	// Port is the discovery port, shared by all engines.
	Port = 53318

	announceEvery = 2 * time.Second
	peerTTL       = 6 * time.Second
	packetVersion = 1
	maxPacket     = 4096
)

// Peer is another engine on this network, already filtered to our room.
type Peer struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Addr     string    `json:"addr"`
	Kind     string    `json:"kind"`
	LastSeen time.Time `json:"-"`
}

// packet is the wire format. It is deliberately short: one datagram, no
// fragmentation, no retries.
type packet struct {
	V    int    `json:"v"`
	Room string `json:"room"`
	ID   string `json:"id"`
	Name string `json:"name"`
	Port int    `json:"port"`
	Kind string `json:"kind"`
}

// Discovery is the announce/listen loop. The zero value is not usable; call New.
type Discovery struct {
	room string
	self packet
	port int

	conn    *net.UDPConn
	writers []net.Conn

	mu    sync.RWMutex
	peers map[string]Peer

	done      chan struct{}
	closeOnce sync.Once
	wg        sync.WaitGroup
}

// New prepares discovery for one room. port is the HTTPS port this engine
// listens on, so peers know where to connect.
func New(roomHash, id, name, kind string, port int) *Discovery {
	return &Discovery{
		room:  roomHash,
		port:  port,
		self:  packet{V: packetVersion, Room: roomHash, ID: id, Name: name, Kind: kind, Port: port},
		peers: make(map[string]Peer),
		done:  make(chan struct{}),
	}
}

// Start binds the multicast group and begins announcing. It returns an error
// when the socket cannot be opened; the engine can then still serve browsers
// directly over its own address.
func (d *Discovery) Start() error {
	group := &net.UDPAddr{IP: net.ParseIP(GroupAddr).To4(), Port: Port}
	conn, err := net.ListenMulticastUDP("udp4", nil, group)
	if err != nil {
		return fmt.Errorf("discovery: listen %s: %w", group, err)
	}
	if err := conn.SetReadBuffer(64 * 1024); err != nil {
		conn.Close()
		return err
	}
	d.conn = conn

	// net.ListenMulticastUDP joins only the default interface. Laptops with
	// Wi-Fi and Ethernet both need to hear the room.
	p := ipv4.NewPacketConn(conn)
	_ = p.SetMulticastLoopback(true)
	for _, ifi := range multicastInterfaces() {
		_ = p.JoinGroup(&ifi, group)
	}

	d.writers = dialWriters(group)

	d.wg.Add(2)
	go d.readLoop(group)
	go d.announceLoop()
	return nil
}

// Peers returns a copy of the current peer table, nearest name first.
func (d *Discovery) Peers() []Peer {
	d.mu.RLock()
	out := make([]Peer, 0, len(d.peers))
	for _, p := range d.peers {
		out = append(out, p)
	}
	d.mu.RUnlock()

	sort.Slice(out, func(i, j int) bool {
		if out[i].Name == out[j].Name {
			return out[i].ID < out[j].ID
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// Close stops both loops and releases the multicast socket.
func (d *Discovery) Close() error {
	d.closeOnce.Do(func() { close(d.done) })
	d.wg.Wait()
	for _, c := range d.writers {
		c.Close()
	}
	if d.conn != nil {
		return d.conn.Close()
	}
	return nil
}

func (d *Discovery) announceLoop() {
	defer d.wg.Done()

	payload, err := json.Marshal(d.self)
	if err != nil {
		return
	}

	tick := time.NewTicker(announceEvery)
	defer tick.Stop()

	d.announce(payload)
	for {
		select {
		case <-d.done:
			return
		case <-tick.C:
			d.announce(payload)
			d.prune()
		}
	}
}

func (d *Discovery) announce(payload []byte) {
	for _, w := range d.writers {
		// A full send buffer on a busy interface only costs this round.
		_, _ = w.Write(payload)
	}
}

func (d *Discovery) readLoop(group *net.UDPAddr) {
	defer d.wg.Done()

	buf := make([]byte, maxPacket)
	for {
		select {
		case <-d.done:
			return
		default:
		}

		_ = d.conn.SetReadDeadline(time.Now().Add(peerTTL))
		n, src, err := d.conn.ReadFromUDP(buf)
		if err != nil {
			if isTimeout(err) {
				d.prune()
				continue
			}
			return
		}
		d.handlePacket(src.IP, buf[:n])
	}
}

// handlePacket applies one datagram. Anything unexpected is ignored: the
// network is untrusted and a malformed announcement must never take the
// discovery loop down.
func (d *Discovery) handlePacket(src net.IP, b []byte) {
	var p packet
	if err := json.Unmarshal(b, &p); err != nil {
		return
	}
	if p.V != packetVersion || p.Room != d.room || p.ID == "" || p.ID == d.self.ID {
		return
	}
	if p.Port <= 0 || p.Port > 65535 {
		return
	}
	if len(p.Name) > 64 || !validKind(p.Kind) {
		return
	}
	ip := src
	if ip == nil || ip.IsUnspecified() {
		return
	}

	peer := Peer{
		ID:       p.ID,
		Name:     p.Name,
		Addr:     net.JoinHostPort(ip.String(), fmt.Sprint(p.Port)),
		Kind:     p.Kind,
		LastSeen: time.Now(),
	}

	d.mu.Lock()
	d.peers[peer.ID] = peer
	d.mu.Unlock()
}

func (d *Discovery) prune() {
	cutoff := time.Now().Add(-peerTTL)
	d.mu.Lock()
	for id, p := range d.peers {
		if p.LastSeen.Before(cutoff) {
			delete(d.peers, id)
		}
	}
	d.mu.Unlock()
}

func validKind(kind string) bool {
	switch kind {
	case "host", "desktop", "mobile", "browser", "tv":
		return true
	}
	return false
}

func multicastInterfaces() []net.Interface {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var out []net.Interface
	for _, ifi := range ifaces {
		if ifi.Flags&net.FlagUp == 0 || ifi.Flags&net.FlagLoopback != 0 {
			continue
		}
		if ifi.Flags&net.FlagMulticast == 0 {
			continue
		}
		out = append(out, ifi)
	}
	return out
}

// dialWriters opens one connected socket per interface so an announcement
// leaves through every NIC the machine actually has.
// shortcut: a NIC that appears after startup is not announced until restart,
// upgrade when laptops start hot-plugging docks.
func dialWriters(group *net.UDPAddr) []net.Conn {
	var out []net.Conn
	for _, ifi := range multicastInterfaces() {
		addr, ok := interfaceIPv4(ifi)
		if !ok {
			continue
		}
		dialer := net.Dialer{LocalAddr: &net.UDPAddr{IP: addr}}
		c, err := dialer.Dial("udp4", group.String())
		if err != nil {
			continue
		}
		udp, ok := c.(*net.UDPConn)
		if !ok {
			c.Close()
			continue
		}
		p := ipv4.NewPacketConn(udp)
		if err := p.SetMulticastInterface(&ifi); err != nil {
			c.Close()
			continue
		}
		_ = p.SetMulticastTTL(2)
		_ = p.SetMulticastLoopback(true)
		out = append(out, c)
	}

	if len(out) == 0 {
		// No usable interface (locked-down VM, no route yet): one best-effort
		// sender still lets the engine hear the room if the OS picks a route.
		c, err := net.Dial("udp4", group.String())
		if err == nil {
			out = append(out, c)
		}
	}
	return out
}

func interfaceIPv4(ifi net.Interface) (net.IP, bool) {
	addrs, err := ifi.Addrs()
	if err != nil {
		return nil, false
	}
	for _, a := range addrs {
		ipnet, ok := a.(*net.IPNet)
		if !ok {
			continue
		}
		ip := ipnet.IP.To4()
		if ip == nil || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
			continue
		}
		return ip, true
	}
	return nil, false
}

func isTimeout(err error) bool {
	ne, ok := err.(net.Error)
	return ok && ne.Timeout()
}
