package proctable

import "github.com/honki12345/plasma-city/internal/runtime"

// ScanAll returns all live agent root processes with a non-empty
// PC_SESSION_ID.
func ScanAll() ([]runtime.LiveRuntime, error) {
	return ScanBySessionID("")
}
