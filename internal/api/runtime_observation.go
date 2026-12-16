package api

import (
	"context"
	"fmt"
	"strings"

	"github.com/honki12345/plasma-city/internal/runtime"
	"github.com/honki12345/plasma-city/internal/session"
	"github.com/honki12345/plasma-city/internal/worker"
)

func observeProviderSession(sp runtime.Provider, sessionName string, processNames []string) worker.LiveObservation {
	sessionName = strings.TrimSpace(sessionName)
	obs := worker.LiveObservation{SessionName: sessionName}
	if sp == nil || sessionName == "" {
		return obs
	}
	liveness := runtime.ObserveLiveness(sp, sessionName, processNames)
	obs.Running = liveness.Running
	obs.Alive = liveness.Alive
	if suspended, err := sp.GetMeta(sessionName, "suspended"); err == nil && strings.TrimSpace(suspended) == "true" {
		obs.Suspended = true
	}
	if sessionID, err := sp.GetMeta(sessionName, "PC_SESSION_ID"); err == nil {
		obs.RuntimeSessionID = strings.TrimSpace(sessionID)
	}
	if !obs.Running {
		return obs
	}
	obs.Attached = sp.IsAttached(sessionName)
	if lastActive, err := sp.GetLastActivity(sessionName); err == nil && !lastActive.IsZero() {
		last := lastActive
		obs.LastActivity = &last
	}
	return obs
}

type providerSessionResponseHandle struct {
	provider     runtime.Provider
	sessionName  string
	providerName string
}

func newProviderSessionResponseHandle(sp runtime.Provider, sessionName, providerName string) sessionResponseHandle {
	sessionName = strings.TrimSpace(sessionName)
	if sp == nil || sessionName == "" {
		return nil
	}
	return providerSessionResponseHandle{
		provider:     sp,
		sessionName:  sessionName,
		providerName: strings.TrimSpace(providerName),
	}
}

func (h providerSessionResponseHandle) State(context.Context) (worker.State, error) {
	state := worker.State{
		SessionName: h.sessionName,
		Provider:    h.providerName,
	}
	if h.provider == nil || !h.provider.IsRunning(h.sessionName) {
		state.Phase = worker.PhaseStopped
		return state, nil
	}
	state.Phase = worker.PhaseReady
	return state, nil
}

func (h providerSessionResponseHandle) Peek(_ context.Context, lines int) (string, error) {
	if h.provider == nil || !h.provider.IsRunning(h.sessionName) {
		return "", fmt.Errorf("%w: %s", session.ErrSessionInactive, h.sessionName)
	}
	return h.provider.Peek(h.sessionName, lines)
}
