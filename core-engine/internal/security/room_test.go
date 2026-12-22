package security

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestNormalizePin(t *testing.T) {
	good := map[string]string{
		"4829":     "4829",
		"12345678": "12345678",
		" 1234 ":   "1234",
		"0000":     "0000",
	}
	for in, want := range good {
		got, err := NormalizePin(in)
		if err != nil {
			t.Errorf("NormalizePin(%q) returned %v, want %q", in, err, want)
			continue
		}
		if got != want {
			t.Errorf("NormalizePin(%q) = %q, want %q", in, got, want)
		}
	}

	bad := []string{"", "123", "123456789", "12a4", "-123", "12 34", "١٢٣٤"}
	for _, in := range bad {
		if _, err := NormalizePin(in); err == nil {
			t.Errorf("NormalizePin(%q) accepted a bad PIN", in)
		}
	}
}

func TestRoomHashIsStableAndSalted(t *testing.T) {
	first := RoomHash("4829")
	if first != RoomHash("4829") {
		t.Fatal("RoomHash is not deterministic")
	}
	if first == RoomHash("4830") {
		t.Fatal("different PINs produced the same hash")
	}
	if len(first) != 64 {
		t.Fatalf("hash is %d chars, want 64 hex chars", len(first))
	}
	if strings.Contains(first, "4829") {
		t.Fatal("hash leaks the PIN")
	}
}

func TestRandomPinIsUsable(t *testing.T) {
	seen := make(map[string]bool)
	for i := 0; i < 200; i++ {
		pin, err := RandomPin()
		if err != nil {
			t.Fatalf("RandomPin: %v", err)
		}
		if _, err := NormalizePin(pin); err != nil {
			t.Fatalf("RandomPin produced %q which NormalizePin rejects: %v", pin, err)
		}
		seen[pin] = true
	}
	if len(seen) < 50 {
		t.Fatalf("only %d unique PINs in 200 draws, entropy looks broken", len(seen))
	}
}

func TestPairTokenValidation(t *testing.T) {
	stored, err := GeneratePairToken("4829")
	if err != nil {
		t.Fatal(err)
	}
	if !ValidatePairToken(stored, PairToken{Token: stored.Token, Room: "4829"}) {
		t.Fatal("valid token rejected")
	}
	if ValidatePairToken(stored, PairToken{Token: stored.Token, Room: "0000"}) {
		t.Fatal("token accepted for the wrong room")
	}
	if ValidatePairToken(stored, PairToken{Token: strings.Repeat("0", 32), Room: "4829"}) {
		t.Fatal("wrong token accepted")
	}
	expired := stored
	expired.Expires = time.Now().Add(-time.Second)
	if ValidatePairToken(expired, PairToken{Token: expired.Token, Room: "4829"}) {
		t.Fatal("expired token accepted")
	}
	if ValidatePairToken(PairToken{}, PairToken{}) {
		t.Fatal("empty token accepted")
	}
}

func TestSavePinAtomicAndValidated(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "pin")
	if err := SavePin(path, "482901"); err != nil {
		t.Fatalf("SavePin: %v", err)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "482901\n" {
		t.Fatalf("pin file = %q", got)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if perm := info.Mode().Perm(); perm != 0o600 {
			t.Fatalf("pin mode = %o, want 600", perm)
		}
	}

	if err := SavePin(path, "not-a-pin"); err == nil {
		t.Fatal("invalid pin accepted")
	}
	got, err = os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "482901\n" {
		t.Fatalf("invalid pin changed the file to %q", got)
	}

	if err := SavePin(path, "12345678"); err != nil {
		t.Fatalf("overwrite: %v", err)
	}
	got, err = os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "12345678\n" {
		t.Fatalf("pin file after overwrite = %q", got)
	}
}
