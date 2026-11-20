// Package lan answers the one question the engine keeps asking: which IPv4
// addresses can another device on this network reach us on?
package lan

import "net"

// LocalIPv4s returns the non-loopback IPv4 addresses of interfaces that are up.
func LocalIPv4s() []net.IP {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}

	var out []net.IP
	for _, ifi := range ifaces {
		if ifi.Flags&net.FlagUp == 0 || ifi.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := ifi.Addrs()
		if err != nil {
			continue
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
			out = append(out, ip)
		}
	}
	return out
}

// PrimaryIPv4 is the address another device should use to reach this machine:
// the source address the OS picks for the default route. A UDP dial sends no
// packets, so this works offline; a VirtualBox or Tailscale adapter can win
// that route, but the client only uses this for the display link.
func PrimaryIPv4() net.IP {
	if conn, err := net.Dial("udp", "8.8.8.8:53"); err == nil {
		defer conn.Close()
		if addr, ok := conn.LocalAddr().(*net.UDPAddr); ok {
			if ip := addr.IP.To4(); ip != nil && !ip.IsLoopback() {
				return ip
			}
		}
	}

	addrs := LocalIPv4s()
	for _, ip := range addrs {
		if ip.IsPrivate() {
			return ip
		}
	}
	if len(addrs) > 0 {
		return addrs[0]
	}
	return nil
}
