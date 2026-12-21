package main

// plasma-city: the nudge-mail sweep (controller watchdog and
// `pc order sweep-nudge-mail`) and the wisp-GC read-message purge skip mail to
// [mail] retention_exempt_recipients (default "human").

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/mail"
)

func TestSweepStaleNudgeMail_KeepsHumanMailOpen(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	human := mailSeed("human-read-old", now.Add(-2*time.Hour))
	human.Assignee = "human"
	agent := mailSeed("agent-read-old", now.Add(-2*time.Hour))
	agent.Assignee = "inbox__impl"
	store := beads.NewMemStoreFrom(100, []beads.Bead{human, agent}, nil)

	exempt := nudgeMailSweepExemptRecipientsForConfig(&config.City{})
	counts, err := countStaleNudgeMail(beads.NudgesStore{Store: store}, beads.MailStore{Store: store}, nil, now,
		nudgeMailSweepDefaultNudgeTTL, nudgeMailSweepDefaultMailTTL, nudgeMailSweepWatchdogCloseBudget, exempt...)
	if err != nil || counts.MailClosed != 1 {
		t.Fatalf("dry-run count = %d, err %v; want 1", counts.MailClosed, err)
	}
	result, err := sweepStaleNudgeMail(beads.NudgesStore{Store: store}, beads.MailStore{Store: store}, nil, now,
		nudgeMailSweepDefaultNudgeTTL, nudgeMailSweepDefaultMailTTL, nudgeMailSweepWatchdogCloseBudget, exempt...)
	if err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if result.MailClosed != 1 {
		t.Fatalf("MailClosed = %d, want 1", result.MailClosed)
	}
	if b, _ := store.Get("human-read-old"); b.Status != "open" {
		t.Errorf("human mail status = %q, want open", b.Status)
	}
	if b, _ := store.Get("agent-read-old"); b.Status != "closed" {
		t.Errorf("agent mail status = %q, want closed", b.Status)
	}
}

func TestNudgeMailSweepExemptRecipients(t *testing.T) {
	if got := nudgeMailSweepExemptRecipientsForConfig(nil); !reflect.DeepEqual(got, []string{"human"}) {
		t.Errorf("nil cfg = %v, want [human]", got)
	}
	cfg := &config.City{}
	cfg.Mail.RetentionExemptRecipients = []string{}
	if got := nudgeMailSweepExemptRecipientsForConfig(cfg); len(got) != 0 {
		t.Errorf("explicit empty = %v, want none", got)
	}

	// Order command path: read from city.toml; a missing city.toml keeps the default.
	if got := nudgeMailSweepExemptRecipientsForCity(t.TempDir()); !reflect.DeepEqual(got, []string{"human"}) {
		t.Errorf("no city.toml = %v, want [human]", got)
	}
	cityPath := t.TempDir()
	toml := "[workspace]\nname = \"t\"\n\n[mail]\nretention_exempt_recipients = [\"human\", \"mayor\"]\n"
	if err := os.WriteFile(filepath.Join(cityPath, "city.toml"), []byte(toml), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := nudgeMailSweepExemptRecipientsForCity(cityPath); !reflect.DeepEqual(got, []string{"human", "mayor"}) {
		t.Errorf("city.toml list = %v, want [human mayor]", got)
	}
}

func TestWispGCForConfig_SkipsHumanMailInReadPurge(t *testing.T) {
	now := time.Now()
	read := map[string]string{mail.ReadMetadataKey: "true"}
	human := makeGCMessageWisp("human-read-old", now.Add(-2*time.Hour), read)
	human.Assignee = "human"
	agent := makeGCMessageWisp("agent-read-old", now.Add(-2*time.Hour), read)
	agent.Assignee = "inbox__impl"
	store := newGCStore([]beads.Bead{human, agent})

	cfg := &config.City{}
	cfg.Daemon.WispGCInterval = "5m"
	cfg.Mail.RetentionTTL = "1h"
	wg := newWispGCForConfig(cfg)
	if wg == nil {
		t.Fatal("newWispGCForConfig returned nil")
	}
	if got := wg.(*memoryWispGC).mailRetentionExempt; !reflect.DeepEqual(got, []string{"human"}) {
		t.Fatalf("mailRetentionExempt = %v, want [human]", got)
	}
	purged, err := wg.runGC(beads.GraphStore{Store: store}, beads.SessionStore{}, beads.MailStore{Store: store}, now)
	if err != nil {
		t.Fatalf("runGC: %v", err)
	}
	if purged != 1 {
		t.Fatalf("purged = %d, want 1", purged)
	}
	assertDeletedIDs(t, store.deletedIDs, "agent-read-old")
	if _, err := store.Get("human-read-old"); err != nil {
		t.Fatalf("human mail must not be purged: %v", err)
	}
}
