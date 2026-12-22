// Command lansync runs the LAN-Sync core engine: discovery, HTTPS, the room
// WebSocket and the embedded web client.
package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	lansync "github.com/lansync/core-engine"
	"github.com/lansync/core-engine/internal/discovery"
	"github.com/lansync/core-engine/internal/lan"
	"github.com/lansync/core-engine/internal/security"
	"github.com/lansync/core-engine/internal/server"
)

const version = "0.1.0"

func main() {
	httpsAddr := flag.String("https", ":8443", "HTTPS/WSS listen address; empty disables it")
	httpAddr := flag.String("http", "", "plain HTTP listen address for clients without TLS, e.g. \":8080\"")
	pinFlag := flag.String("pin", "", "room PIN, 4-8 digits (generated on first run, then remembered)")
	nameFlag := flag.String("name", "", "device name shown to peers (default: hostname)")
	dataDir := flag.String("data", "", "state directory for the certificate and PIN")
	flag.Parse()

	dir := *dataDir
	if dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			log.Fatalf("config dir: %v", err)
		}
		dir = filepath.Join(base, "lansync")
	}

	pin, err := resolvePin(dir, *pinFlag)
	if err != nil {
		log.Fatalf("room PIN: %v", err)
	}

	name := *nameFlag
	if name == "" {
		name, _ = os.Hostname()
	}
	if name == "" {
		name = "LAN-Sync"
	}

	if *httpsAddr == "" && *httpAddr == "" {
		log.Fatal("nothing to serve: pass -https and/or -http")
	}

	// Load or create CA, issue leaf certificate for the engine
	leafCert, ca, err := security.LoadOrCreateLeafCert(filepath.Join(dir, "tls"))
	if err != nil {
		log.Fatalf("tls: %v", err)
	}

	roomHash := security.RoomHash(pin)
	selfID := randomID()

	// Generate initial pair token
	pairToken, err := security.GeneratePairToken(pin)
	if err != nil {
		log.Fatalf("pair token: %v", err)
	}

	// Determine primary LAN IP for origin/host checks
	var primaryIP string
	if ips := lan.LocalIPv4s(); len(ips) > 0 {
		primaryIP = ips[0].String()
	}

	var disc *discovery.Discovery
	if port := announcePort(*httpsAddr, *httpAddr); port > 0 {
		disc = discovery.New(selfID, name, "host", port)
		if err := disc.Start(); err != nil {
			log.Printf("discovery disabled: %v", err)
			disc = nil
		}
	}

	engine := server.New(server.Config{
		Pin:           pin,
		RoomHash:      roomHash,
		Name:          name,
		PeerID:        selfID,
		Kind:          "host",
		Version:       version,
		Web:           lansync.WebDist(),
		Discovery:     disc,
		PairToken:     pairToken,
		HTTPOnly:      *httpsAddr == "",
		PrimaryIP:     primaryIP,
		CAFingerprint: ca.Fingerprint,
		CACertPath:    filepath.Join(dir, "tls", "ca.pem"),
	})
	handler := engine.Handler()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errs := make(chan error, 2)

	var httpsSrv *http.Server
	if *httpsAddr != "" {
		httpsSrv = &http.Server{
			Addr:              *httpsAddr,
			Handler:           handler,
			ReadHeaderTimeout: 10 * time.Second,
			TLSConfig: &tls.Config{
				Certificates: []tls.Certificate{*leafCert},
				MinVersion:   tls.VersionTLS12,
			},
			// WebSocket upgrades need Hijack, which HTTP/2 does not offer here.
			TLSNextProto: map[string]func(*http.Server, *tls.Conn, http.Handler){},
		}
		go func() {
			if err := httpsSrv.ListenAndServeTLS("", ""); err != nil && !errors.Is(err, http.ErrServerClosed) {
				errs <- err
			}
		}()
	}

	var httpSrv *http.Server
	if *httpAddr != "" {
		httpSrv = &http.Server{
			Addr:              *httpAddr,
			Handler:           handler,
			ReadHeaderTimeout: 10 * time.Second,
		}
		go func() {
			if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				errs <- err
			}
		}()
	}

	printBanner(pin, name, *httpsAddr, *httpAddr, disc != nil, primaryIP, ca.Fingerprint)

	select {
	case err := <-errs:
		log.Printf("server: %v", err)
	case <-ctx.Done():
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if httpsSrv != nil {
		_ = httpsSrv.Shutdown(shutdownCtx)
	}
	if httpSrv != nil {
		_ = httpSrv.Shutdown(shutdownCtx)
	}
	engine.Close()
	if disc != nil {
		_ = disc.Close()
	}
}

// resolvePin prefers the flag, then the remembered PIN, then a fresh one.
// A stable PIN means paired devices do not need re-pairing after a restart.
func resolvePin(dir, flagPin string) (string, error) {
	if flagPin != "" {
		return security.NormalizePin(flagPin)
	}
	path := filepath.Join(dir, "pin")
	if b, err := os.ReadFile(path); err == nil {
		if pin, err := security.NormalizePin(string(b)); err == nil {
			return pin, nil
		}
	}
	pin, err := security.RandomPin()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	if err := os.WriteFile(path, []byte(pin+"\n"), 0o600); err != nil {
		return "", err
	}
	return pin, nil
}

func announcePort(httpsAddr, httpAddr string) int {
	for _, addr := range []string{httpsAddr, httpAddr} {
		if addr == "" {
			continue
		}
		_, port, err := net.SplitHostPort(addr)
		if err != nil {
			continue
		}
		if n, err := strconv.Atoi(port); err == nil && n > 0 {
			return n
		}
	}
	return 0
}

func printBanner(pin, name, httpsAddr, httpAddr string, discovered bool, primaryIP, caFingerprint string) {
	scheme, port := "https", announcePort(httpsAddr, httpAddr)
	if httpsAddr == "" {
		scheme = "http"
	}

	fmt.Printf("\nLAN-Sync %s · %s\n", version, name)
	fmt.Printf("Room PIN   %s\n", pin)
	if primaryIP != "" {
		fmt.Printf("Primary IP %s\n", primaryIP)
	}
	for _, ip := range lan.LocalIPv4s() {
		fmt.Printf("  %s://%s:%d\n", scheme, ip, port)
	}
	fmt.Printf("  %s://localhost:%d\n", scheme, port)
	if httpsAddr != "" && httpAddr != "" {
		fmt.Printf("  http://localhost:%s  (fallback - INSECURE)\n", portOf(httpAddr))
	}
	if discovered {
		fmt.Printf("Discovery  %s:%d over multicast\n", discovery.GroupAddr, discovery.Port)
	} else {
		fmt.Printf("Discovery  off — only browsers on this machine can join\n")
	}
	fmt.Printf("CA Fingerprint %s\n", caFingerprint)
	fmt.Printf("Certificate is signed by LAN-Sync Root CA.\n\n")
}

func portOf(addr string) string {
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return addr
	}
	return port
}

func randomID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("peer-%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}
