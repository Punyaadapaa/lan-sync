// Package lansync carries the built web client so the engine ships as one
// binary with no side files.
package lansync

import (
	"embed"
	"io/fs"
)

//go:embed all:web-dist
var webDist embed.FS

// WebDist is the embedded client, rooted at its index.html.
func WebDist() fs.FS {
	sub, err := fs.Sub(webDist, "web-dist")
	if err != nil {
		// Only reachable if the embed path above is renamed.
		panic("lansync: embedded web-dist is missing: " + err.Error())
	}
	return sub
}
