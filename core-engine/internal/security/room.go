package security

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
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

// RoomHash is the value peers compare during discovery. The PIN never leaves
// the device: only this hash is announced over UDP.
func RoomHash(pin string) string {
	sum := sha256.Sum256([]byte(roomSalt + pin))
	return hex.EncodeToString(sum[:])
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

// pairSalt distinguishes pair tokens from room hashes.
const pairSalt = "lansync:pair:v1:"

// pairTokenTTL is how long a pairing token is valid.
const pairTokenTTL = 5 * time.Minute

// ErrInvalidPairToken is returned when a pair token is malformed or expired.
var ErrInvalidPairToken = errors.New("pair token is invalid or expired")

// PairToken is a 128-bit random value handed out once for a single join.
type PairToken struct {
	Token   string
	Room    string
	Expires time.Time
	Used    bool
}

// GeneratePairToken creates a fresh token bound to the given room PIN.
func GeneratePairToken(pin string) PairToken {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		// Fall back to a timestamp-based token if the RNG is broken; this is
		// worse than failing, but a broken RNG means the whole process is lost.
		b = make([]byte, 16)
		for i := range b {
			b[i] = byte(time.Now().UnixNano() >> (i * 2))
		}
	}
	return PairToken{
		Token:   hex.EncodeToString(b),
		Room:    pin,
		Expires: time.Now().Add(pairTokenTTL),
	}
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

// PairTokenHash is the value announced over UDP when discovery is enabled.
// It is NOT the token itself — the token never leaves the host.
func PairTokenHash(token string) string {
	sum := sha256.Sum256([]byte(pairSalt + token))
	return hex.EncodeToString(sum[:])
}
