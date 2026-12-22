package security

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"time"

	"github.com/lansync/core-engine/internal/lan"
)

const (
	certLifetime   = 365 * 24 * time.Hour
	caCertLifetime = 10 * 365 * 24 * time.Hour // 10 years for root CA
)

// CA holds the root certificate authority and its private key.
type CA struct {
	Cert         *x509.Certificate
	PrivateKey   *ecdsa.PrivateKey
	Fingerprint  string // SHA-256 of CA public key (SPKI)
}

// LoadOrCreateCA loads the root CA from dir, generating one on first run.
// Returns the CA and its SHA-256 SPKI fingerprint.
func LoadOrCreateCA(dir string) (*CA, error) {
	caCertPath := filepath.Join(dir, "ca.pem")
	caKeyPath := filepath.Join(dir, "ca.key")

	if ca, err := loadCAFromDisk(caCertPath, caKeyPath); err == nil {
		return ca, nil
	}

	ca := generateCA()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	if err := writeCAToDisk(ca, caCertPath, caKeyPath); err != nil {
		return nil, err
	}
	return ca, nil
}

func loadCAFromDisk(certPath, keyPath string) (*CA, error) {
	certPEM, err := os.ReadFile(certPath)
	if err != nil {
		return nil, err
	}
	keyPEM, err := os.ReadFile(keyPath)
	if err != nil {
		return nil, err
	}
	block, _ := pem.Decode(certPEM)
	if block == nil {
		return nil, errors.New("invalid CA certificate PEM")
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, err
	}
	keyBlock, _ := pem.Decode(keyPEM)
	if keyBlock == nil {
		return nil, errors.New("invalid CA key PEM")
	}
	privKey, err := x509.ParsePKCS8PrivateKey(keyBlock.Bytes)
	if err != nil {
		return nil, err
	}
	fp := certFingerprint(cert)
	return &CA{Cert: cert, PrivateKey: privKey.(*ecdsa.PrivateKey), Fingerprint: fp}, nil
}

func writeCAToDisk(ca *CA, certPath, keyPath string) error {
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: ca.Cert.Raw})
	if err := os.WriteFile(certPath, certPEM, 0o644); err != nil {
		return err
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(ca.PrivateKey)
	if err != nil {
		return err
	}
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER})
	return os.WriteFile(keyPath, keyPEM, 0o600)
}

func generateCA() *CA {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		panic("tls: failed to generate CA key: " + err.Error())
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		panic("tls: failed to generate CA serial: " + err.Error())
	}

	tmpl := x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{CommonName: "LAN-Sync Root CA", Organization: []string{"LAN-Sync"}},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(caCertLifetime),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		BasicConstraintsValid: true,
		IsCA:                  true,
		MaxPathLen:            1,
	}

	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &key.PublicKey, key)
	if err != nil {
		panic("tls: failed to create CA certificate: " + err.Error())
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		panic("tls: failed to parse CA certificate: " + err.Error())
	}
	fp := certFingerprint(cert)
	return &CA{Cert: cert, PrivateKey: key, Fingerprint: fp}
}

// IssueLeafCert issues a new leaf certificate signed by the CA for the engine.
// The leaf is for TLS server auth with SANs for localhost and LAN IPs.
func IssueLeafCert(ca *CA) (*tls.Certificate, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return nil, err
	}

	ips := []net.IP{net.IPv4(127, 0, 0, 1), net.IPv6loopback}
	ips = append(ips, lan.LocalIPv4s()...)

	tmpl := x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{CommonName: "LAN-Sync", Organization: []string{"LAN-Sync"}},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(certLifetime),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
		DNSNames:              []string{"localhost"},
		IPAddresses:           ips,
	}

	der, err := x509.CreateCertificate(rand.Reader, &tmpl, ca.Cert, &key.PublicKey, ca.PrivateKey)
	if err != nil {
		return nil, err
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return nil, err
	}

	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER})

	var cert tls.Certificate
	cert, err = tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		return nil, err
	}
	return &cert, nil
}

// certFingerprint returns the SHA-256 of the certificate's SPKI (Subject Public Key Info).
// This is the value used for certificate pinning.
func certFingerprint(cert *x509.Certificate) string {
	spki, err := x509.MarshalPKIXPublicKey(cert.PublicKey)
	if err != nil {
		panic("tls: failed to marshal SPKI: " + err.Error())
	}
	sum := sha256.Sum256(spki)
	return hex.EncodeToString(sum[:])
}

// LoadOrCreateLeafCert loads or creates the CA, then loads or issues a leaf certificate.
// The leaf certificate is persisted to disk for reuse across restarts.
func LoadOrCreateLeafCert(dir string) (*tls.Certificate, *CA, error) {
	ca, err := LoadOrCreateCA(dir)
	if err != nil {
		return nil, nil, err
	}

	// Try to load existing leaf cert
	leafCertPath := filepath.Join(dir, "cert.pem")
	leafKeyPath := filepath.Join(dir, "key.pem")
	if leaf, err := loadLeafFromDisk(leafCertPath, leafKeyPath); err == nil {
		return leaf, ca, nil
	}

	// Issue new leaf cert
	leaf, err := IssueLeafCert(ca)
	if err != nil {
		return nil, nil, err
	}

	// Persist leaf cert
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, nil, err
	}
	if err := writeLeafToDisk(leaf, leafCertPath, leafKeyPath); err != nil {
		return nil, nil, err
	}

	return leaf, ca, nil
}

func loadLeafFromDisk(certPath, keyPath string) (*tls.Certificate, error) {
	certPEM, err := os.ReadFile(certPath)
	if err != nil {
		return nil, err
	}
	keyPEM, err := os.ReadFile(keyPath)
	if err != nil {
		return nil, err
	}
	var cert tls.Certificate
	cert, err = tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		return nil, err
	}
	return &cert, nil
}

func writeLeafToDisk(leaf *tls.Certificate, certPath, keyPath string) error {
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: leaf.Certificate[0]})
	if err := os.WriteFile(certPath, certPEM, 0o644); err != nil {
		return err
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(leaf.PrivateKey)
	if err != nil {
		return err
	}
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER})
	return os.WriteFile(keyPath, keyPEM, 0o600)
}