package security

import (
	"bytes"
	"crypto/x509"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLoadOrCreateLeafCertPersists(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "tls")

	firstLeaf, firstCA, err := LoadOrCreateLeafCert(dir)
	if err != nil {
		t.Fatalf("first call: %v", err)
	}
	secondLeaf, secondCA, err := LoadOrCreateLeafCert(dir)
	if err != nil {
		t.Fatalf("second call: %v", err)
	}
	if !bytes.Equal(firstLeaf.Certificate[0], secondLeaf.Certificate[0]) {
		t.Fatal("certificate was regenerated instead of reused")
	}
	if firstCA.Fingerprint != secondCA.Fingerprint {
		t.Fatal("CA fingerprint changed between calls")
	}

	leaf, err := x509.ParseCertificate(firstLeaf.Certificate[0])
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

func TestLoadOrCreateLeafCertReplacesCorruptPair(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, filepath.Join(dir, "ca.pem"), "not a certificate")
	writeTestFile(t, filepath.Join(dir, "ca.key"), "not a key")

	if _, _, err := LoadOrCreateLeafCert(dir); err != nil {
		t.Fatalf("corrupt pair should be regenerated, got %v", err)
	}
}

func TestCAFingerprintIsValid(t *testing.T) {
	dir := t.TempDir()
	_, ca, err := LoadOrCreateLeafCert(dir)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if len(ca.Fingerprint) != 64 {
		t.Fatalf("fingerprint is %d chars, want 64 hex chars", len(ca.Fingerprint))
	}
	// Fingerprint should be stable
	_, ca2, err := LoadOrCreateLeafCert(dir)
	if err != nil {
		t.Fatalf("second load: %v", err)
	}
	if ca.Fingerprint != ca2.Fingerprint {
		t.Fatal("CA fingerprint not stable across loads")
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
