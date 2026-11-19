package security

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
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
//
// shortcut: the hash is offline-enumerable (10k PINs), so it selects a room
// rather than protecting one. That matches a trusted home LAN; upgrade to a
// keyed handshake if the engine ever has to face an untrusted network.
func RoomHash(pin string) string {
	sum := sha256.Sum256([]byte(roomSalt + pin))
	return hex.EncodeToString(sum[:])
}

// RandomPin returns a 4-digit PIN from a CSPRNG.
func RandomPin() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(9000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%04d", n.Int64()+1000), nil
}
