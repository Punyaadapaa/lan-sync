package security

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// roomSalt keeps a room hash from being a plain SHA-256 of a 4-digit number
// that anyone could precompute.
const roomSalt = "lansync:room:v1:"

// ErrInvalidPin is returned for anything that is not 4 to 8 digits.
var ErrInvalidPin = errors.New("room PIN must be 4 to 8 digits")

// NormalizePin trims a PIN and rejects anything a user could not type on a
// phone keypad.
func NormalizePin(pin string) (string, error) {
	p := strings.TrimSpace(pin)
	if len(p) < 4 || len(p) > 8 {
		return "", ErrInvalidPin
	}
	for _, r := range p {
		if r < '0' || r > '9' {
			return "", ErrInvalidPin
		}
	}
	return p, nil
}

// RoomHash is what clients send in the WebSocket hello instead of the raw
// PIN. It is never announced over UDP, so it cannot be captured and
// brute-forced offline.
func RoomHash(pin string) string {
	sum := sha256.Sum256([]byte(roomSalt + pin))
	return hex.EncodeToString(sum[:])
}

// SavePin writes pin to path atomically with 0600 permissions. It validates
// the PIN first so a bad value never replaces a working file.
func SavePin(path, pin string) error {
	pin, err := NormalizePin(pin)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".pin-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	fail := func(err error) error {
		_ = tmp.Close()
		_ = os.Remove(name)
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		return fail(err)
	}
	if _, err := tmp.WriteString(pin + "\n"); err != nil {
		return fail(err)
	}
	if err := tmp.Sync(); err != nil {
		return fail(err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(name)
		return err
	}
	if err := os.Rename(name, path); err != nil {
		_ = os.Remove(name)
		return err
	}
	if d, err := os.Open(dir); err == nil {
		_ = d.Sync()
		_ = d.Close()
	}
	return nil
}

// RandomPin returns a 6-digit PIN from a CSPRNG. 4 digits are still accepted
// when a user forces them, but the default entropy is higher.
func RandomPin() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(900000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()+100000), nil
}

// --- Pair tokens -----------------------------------------------------------

// pairTokenTTL is how long a pairing token is valid.
const pairTokenTTL = 5 * time.Minute

// PairToken is a 128-bit random value handed out once for a single join.
type PairToken struct {
	Token   string
	Room    string
	Expires time.Time
	Used    bool
}

// GeneratePairToken creates a fresh token bound to the given room PIN.
// It fails rather than falling back to a predictable timestamp: a weak token
// that looks valid is worse than no token.
func GeneratePairToken(pin string) (PairToken, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return PairToken{}, err
	}
	return PairToken{
		Token:   hex.EncodeToString(b),
		Room:    pin,
		Expires: time.Now().Add(pairTokenTTL),
	}, nil
}

// ValidatePairToken checks a token against the stored one. Single use is the
// caller's job; this only rejects a wrong, expired, or empty stored token.
func ValidatePairToken(stored, incoming PairToken) bool {
	if stored.Token == "" || time.Now().After(stored.Expires) {
		return false
	}
	if subtle.ConstantTimeCompare([]byte(stored.Token), []byte(incoming.Token)) != 1 {
		return false
	}
	return stored.Room == incoming.Room
}
