package beadmail

// plasma-city: mail addressed to an exempt recipient ([mail]
// retention_exempt_recipients, default "human") is never closed by the
// read-mail retention sweep nor deleted by the read-message purge; it leaves
// the open mail list only when someone archives it. Agent mail is swept as
// before.

import (
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/mail"
)

func toRecipient(to string) func(*beads.Bead) {
	return func(b *beads.Bead) { b.Assignee = to }
}

func TestSweepReadMessagesBefore_SkipsExemptRecipientMail(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	old := now.Add(-2 * time.Hour)
	seed := []beads.Bead{
		readMailSeed("human-read-old", old, toRecipient("human")),
		readMailSeed("human-unread-old", old, toRecipient("human"), func(b *beads.Bead) { b.Labels = nil }),
		readMailSeed("agent-read-old", old, toRecipient("inbox__impl")),
	}
	store := beads.NewMemStoreFrom(100, seed, nil)
	mailStore := beads.MailStore{Store: store}

	closed, closeErrs, listErr := SweepReadMessagesBefore(mailStore, now.Add(-time.Hour), 0, RetentionSweepCloseReason, "human")
	if listErr != nil || len(closeErrs) != 0 {
		t.Fatalf("sweep errors: list=%v close=%v", listErr, closeErrs)
	}
	if closed != 1 {
		t.Fatalf("closed = %d, want 1 (agent mail only)", closed)
	}
	for _, id := range []string{"human-read-old", "human-unread-old"} {
		b, err := store.Get(id)
		if err != nil {
			t.Fatalf("Get(%s): %v", id, err)
		}
		if b.Status != "open" {
			t.Errorf("%s status = %q, want open (human mail must not be swept)", id, b.Status)
		}
		if _, ok := b.Metadata["close_reason"]; ok {
			t.Errorf("%s unexpectedly stamped close_reason", id)
		}
	}
	b, err := store.Get("agent-read-old")
	if err != nil {
		t.Fatalf("Get(agent-read-old): %v", err)
	}
	if b.Status != "closed" || b.Metadata["close_reason"] != RetentionSweepCloseReason {
		t.Errorf("agent-read-old = %q/%q, want closed with retention reason", b.Status, b.Metadata["close_reason"])
	}
}

// Without exemptions the sweep keeps the upstream behavior and closes human
// mail too — the exemption comes only from the caller (config).
func TestSweepReadMessagesBefore_NoExemptionKeepsUpstreamBehavior(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	store := beads.NewMemStoreFrom(100, []beads.Bead{
		readMailSeed("human-read-old", now.Add(-2*time.Hour), toRecipient("human")),
	}, nil)
	closed, _, listErr := SweepReadMessagesBefore(beads.MailStore{Store: store}, now.Add(-time.Hour), 0, RetentionSweepCloseReason)
	if listErr != nil || closed != 1 {
		t.Fatalf("closed=%d listErr=%v, want 1 closed", closed, listErr)
	}
}

// A backlog of exempt human mail older than every agent mail must not use up
// the sweep limit: the limit counts only closable mail.
func TestSweepReadMessagesBefore_ExemptBacklogDoesNotStarveLimit(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	seed := []beads.Bead{
		readMailSeed("human-1", now.Add(-5*time.Hour), toRecipient("human")),
		readMailSeed("human-2", now.Add(-4*time.Hour), toRecipient("human")),
		readMailSeed("human-3", now.Add(-3*time.Hour), toRecipient("human")),
		readMailSeed("agent-1", now.Add(-2*time.Hour), toRecipient("inbox__impl")),
		readMailSeed("agent-2", now.Add(-90*time.Minute), toRecipient("inbox__merger")),
	}
	store := beads.NewMemStoreFrom(100, seed, nil)
	mailStore := beads.MailStore{Store: store}

	count, err := CountReadMessagesBefore(mailStore, now.Add(-time.Hour), 2, "human")
	if err != nil || count != 2 {
		t.Fatalf("count = %d, err = %v; want 2", count, err)
	}
	closed, closeErrs, listErr := SweepReadMessagesBefore(mailStore, now.Add(-time.Hour), 2, RetentionSweepCloseReason, "human")
	if listErr != nil || len(closeErrs) != 0 || closed != 2 {
		t.Fatalf("closed=%d list=%v close=%v; want 2 agent mails closed", closed, listErr, closeErrs)
	}
	for _, id := range []string{"agent-1", "agent-2"} {
		if b, _ := store.Get(id); b.Status != "closed" {
			t.Errorf("%s status = %q, want closed", id, b.Status)
		}
	}
	for _, id := range []string{"human-1", "human-2", "human-3"} {
		if b, _ := store.Get(id); b.Status != "open" {
			t.Errorf("%s status = %q, want open", id, b.Status)
		}
	}
}

func TestPurgeReadMessageWisps_SkipsExemptRecipientMail(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	aged := now.Add(-2 * time.Hour)
	read := map[string]string{mail.ReadMetadataKey: "true"}
	wisp := func(id, to, status string) beads.Bead {
		return beads.Bead{ID: id, Type: "message", Status: status, Assignee: to, CreatedAt: aged, Metadata: read, Ephemeral: true}
	}
	seed := []beads.Bead{
		wisp("human-read-open", "human", "open"),
		wisp("human-read-closed", "human", "closed"),
		wisp("agent-read-open", "inbox__impl", "open"),
	}
	store := &deleteTrackStore{MemStore: beads.NewMemStoreFrom(100, seed, nil), failDelete: map[string]error{}}

	purged, err := PurgeReadMessageWisps(beads.MailStore{Store: store}, now.Add(-time.Hour), "human")
	if err != nil {
		t.Fatalf("purge: %v", err)
	}
	if purged != 1 || len(store.deleted) != 1 || store.deleted[0] != "agent-read-open" {
		t.Fatalf("purged=%d deleted=%v, want only agent-read-open", purged, store.deleted)
	}
	for _, id := range []string{"human-read-open", "human-read-closed"} {
		if _, err := store.Get(id); err != nil {
			t.Errorf("%s must not be deleted: %v", id, err)
		}
	}
}

// Human mail leaves the open list only when it is archived: after the sweep
// skips it, Archive still closes it and the mailbox no longer lists it.
func TestExemptHumanMail_ClosesOnlyOnArchive(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	store := beads.NewMemStoreFrom(100, []beads.Bead{
		readMailSeed("human-read-old", now.Add(-2*time.Hour), toRecipient("human")),
	}, nil)
	p := New(store)

	if closed, _, _ := SweepReadMessagesBefore(beads.MailStore{Store: store}, now.Add(-time.Hour), 0, RetentionSweepCloseReason, "human"); closed != 0 {
		t.Fatalf("sweep closed %d, want 0", closed)
	}
	if msgs, err := p.All("human"); err != nil || len(msgs) != 1 {
		t.Fatalf("All(human) = %d msgs, err %v; want the read mail still listed", len(msgs), err)
	}
	if err := p.Archive("human-read-old"); err != nil {
		t.Fatalf("Archive: %v", err)
	}
	b, err := store.Get("human-read-old")
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if b.Status != "closed" {
		t.Fatalf("status after archive = %q, want closed", b.Status)
	}
	if msgs, err := p.All("human"); err != nil || len(msgs) != 0 {
		t.Fatalf("All(human) after archive = %d msgs, err %v; want none", len(msgs), err)
	}
}
