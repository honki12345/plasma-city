package api

import (
	"errors"
	"net/http"

	"github.com/honki12345/plasma-city/internal/beads"
)

func writeStoreError(w http.ResponseWriter, err error) {
	if errors.Is(err, beads.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", err.Error())
		return
	}
	writeError(w, http.StatusInternalServerError, "internal", err.Error())
}
