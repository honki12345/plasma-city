package main

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/runtime"
	"github.com/honki12345/plasma-city/internal/session"
)

// The dashboard's reply-with-notify goes through controllerState: it must
// resolve the recipient in the controller's own city and queue the same mail
// nudge `pc mail reply --notify` queues (source mail, "You have mail from …",
// the reply ID as the withdraw-once-read reference).
func TestControllerStateNotifyMailRecipientQueuesMailNudge(t *testing.T) {
	t.Setenv("PC_BEADS", "file")
	dir := t.TempDir()
	store := openNudgeBeadStore(dir)
	fake := runtime.NewFake()
	mgr := newSessionManagerWithConfig(dir, store, fake, nil)
	info, err := mgr.CreateSession(context.Background(), session.CreateOptions{Template: "planner", Title: "Planner", Command: "claude", WorkDir: dir, Provider: "claude", Hints: runtime.Config{WorkDir: dir}, ExtraMeta: map[string]string{"session_origin": "manual"}})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if err := mgr.Suspend(info.ID); err != nil {
		t.Fatalf("Suspend: %v", err)
	}

	prevManaged := nudgeCityUsesManagedReconciler
	nudgeCityUsesManagedReconciler = func(string) bool { return false }
	t.Cleanup(func() { nudgeCityUsesManagedReconciler = prevManaged })

	cs := &controllerState{
		cfg:           &config.City{Agents: []config.Agent{{Name: "planner", Provider: "claude"}}},
		sp:            fake,
		cityBeadStore: store.Store,
		cityPath:      dir,
	}
	if err := cs.NotifyMailRecipient(info.ID, "human", "pc-mail-7"); err != nil {
		t.Fatalf("NotifyMailRecipient: %v", err)
	}

	target, err := resolveNudgeTargetInStore(dir, cs.cfg, store.Store, info.ID)
	if err != nil {
		t.Fatalf("resolveNudgeTargetInStore: %v", err)
	}
	pending, _, _, err := listQueuedNudgesForTarget(dir, target, time.Now())
	if err != nil {
		t.Fatalf("listQueuedNudgesForTarget: %v", err)
	}
	if len(pending) != 1 {
		t.Fatalf("pending = %d, want 1", len(pending))
	}
	if pending[0].Source != "mail" || pending[0].Message != "You have mail from human" {
		t.Fatalf("nudge = %q from %q, want the mail reminder", pending[0].Message, pending[0].Source)
	}
	if ref := pending[0].Reference; ref == nil || ref.Kind != "mail" || ref.ID != "pc-mail-7" {
		t.Fatalf("Reference = %#v, want {Kind: mail, ID: pc-mail-7}", ref)
	}
}

// An unknown recipient is reported, not silently dropped (the API logs it).
func TestControllerStateNotifyMailRecipientUnknownRecipient(t *testing.T) {
	t.Setenv("PC_BEADS", "file")
	dir := t.TempDir()
	store := openNudgeBeadStore(dir)
	cs := &controllerState{
		cfg:           &config.City{},
		sp:            runtime.NewFake(),
		cityBeadStore: store.Store,
		cityPath:      dir,
	}
	err := cs.NotifyMailRecipient("nobody", "human", "pc-mail-8")
	if !errors.Is(err, session.ErrSessionNotFound) {
		t.Fatalf("err = %v, want ErrSessionNotFound", err)
	}
}
