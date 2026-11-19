package security

import (
	"bytes"
	"crypto/x509"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLoadOrCreateCertPersists(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "tls")

	first, err := LoadOrCreateCert(dir)
	if err != nil {
		t.Fatalf("first call: %v", err)
	}
	second, err := LoadOrCreateCert(dir)
	if err != nil {
		t.Fatalf("second call: %v", err)
	}
	if !bytes.Equal(first.Certificate[0], second.Certificate[0]) {
		t.Fatal("certificate was regenerated instead of reused")
	}

	leaf, err := x509.ParseCertificate(first.Certificate[0])
	if err != nil {
		t.Fatalf("parse certificate: %v", err)
	}
	if !leaf.NotAfter.After(time.Now().Add(30 * 24 * time.Hour)) {
		t.Errorf("certificate expires too soon: %v", leaf.NotAfter)
	}

	var names []string
	names = append(names, leaf.DNSNames...)
	for _, ip := range leaf.IPAddresses {
		names = append(names, ip.String())
	}
	for _, want := range []string{"localhost", "127.0.0.1", "::1"} {
		if !contains(names, want) {
			t.Errorf("certificate SANs %v do not include %q", names, want)
		}
	}
}

func TestLoadOrCreateCertReplacesCorruptPair(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, filepath.Join(dir, "cert.pem"), "not a certificate")
	writeTestFile(t, filepath.Join(dir, "key.pem"), "not a key")

	if _, err := LoadOrCreateCert(dir); err != nil {
		t.Fatalf("corrupt pair should be regenerated, got %v", err)
	}
}

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func contains(list []string, want string) bool {
	for _, v := range list {
		if v == want {
			return true
		}
	}
	return false
}
