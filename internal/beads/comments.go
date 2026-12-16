package beads

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	beadslib "github.com/steveyegge/beads"
)

// BeadComment is one note on a bead's comment thread (bd's comments table).
// The dashboard's human-gate review writes the operator's change-request
// reason here so the next worker reads it next to the work.
type BeadComment struct {
	ID        string    `json:"id"`
	Author    string    `json:"author,omitempty"`
	Text      string    `json:"text"`
	CreatedAt time.Time `json:"created_at"`
}

// Commenter is the optional comment-thread capability. Not every Store has
// a comment table, so callers discover it with CommenterFor and refuse
// cleanly when it is absent instead of widening Store.
type Commenter interface {
	AddComment(id, author, text string) (BeadComment, error)
	Comments(id string) ([]BeadComment, error)
}

// ErrCommentsUnsupported reports a store with no comment thread.
var ErrCommentsUnsupported = errors.New("bead store does not support comments")

// CommenterFor returns store's comment capability, looking through the
// class wrappers (WorkStore et al., via ConditionalWritesResolveTarget) and
// the CachingStore (comments are not cached, so the backing answers).
func CommenterFor(store Store) (Commenter, bool) {
	for range 8 {
		if store == nil {
			return nil, false
		}
		if c, ok := store.(Commenter); ok {
			return c, true
		}
		var next Store
		switch w := store.(type) {
		case *CachingStore:
			next = w.Backing()
		case ConditionalWritesResolveTargeter:
			next = w.ConditionalWritesResolveTarget()
		}
		if next == nil || next == store {
			return nil, false
		}
		store = next
	}
	return nil, false
}

// --- BdStore: bd comments add / bd comments <id> --json ---

type bdComment struct {
	ID        json.RawMessage `json:"id"`
	Author    string          `json:"author"`
	Text      string          `json:"text"`
	CreatedAt time.Time       `json:"created_at"`
}

func (c bdComment) toBeadComment() BeadComment {
	id := strings.Trim(string(c.ID), `"`)
	return BeadComment{ID: id, Author: c.Author, Text: c.Text, CreatedAt: c.CreatedAt}
}

// AddComment appends a comment to id's thread.
func (s *BdStore) AddComment(id, author, text string) (BeadComment, error) {
	args := []string{"comments", "add", "--json", id, text}
	if strings.TrimSpace(author) != "" {
		args = []string{"comments", "add", "--json", "--author", author, id, text}
	}
	out, err := s.runBDTransientWriteOutput(args...)
	if err != nil {
		if isBdNotFound(err) {
			return BeadComment{}, fmt.Errorf("commenting on %q: %w", id, ErrNotFound)
		}
		return BeadComment{}, fmt.Errorf("commenting on %q: %w", id, err)
	}
	var c bdComment
	if err := json.Unmarshal(out, &c); err != nil {
		return BeadComment{Author: author, Text: text, CreatedAt: time.Now().UTC()}, nil //nolint:nilerr // the write landed; only the echo is unreadable
	}
	return c.toBeadComment(), nil
}

// Comments lists id's thread oldest first.
func (s *BdStore) Comments(id string) ([]BeadComment, error) {
	out, err := s.runBDTransientRead("comments", "--json", id)
	if err != nil {
		if isBdNotFound(err) {
			return nil, fmt.Errorf("listing comments on %q: %w", id, ErrNotFound)
		}
		return nil, fmt.Errorf("listing comments on %q: %w", id, err)
	}
	var raw []bdComment
	if err := json.Unmarshal(out, &raw); err != nil {
		return nil, fmt.Errorf("decoding comments on %q: %w", id, err)
	}
	res := make([]BeadComment, 0, len(raw))
	for _, c := range raw {
		res = append(res, c.toBeadComment())
	}
	return res, nil
}

// --- NativeDoltStore: beadslib comment table ---

// AddComment appends a comment through the upstream storage layer.
func (s *NativeDoltStore) AddComment(id, author, text string) (BeadComment, error) {
	storage, release, err := s.acquireStorage()
	if err != nil {
		return BeadComment{}, err
	}
	defer release()
	if strings.TrimSpace(author) == "" {
		author = s.actor
	}
	ctx, cancel := nativeDoltOperationContext(context.TODO())
	defer cancel()
	c, err := storage.AddIssueComment(ctx, id, author, text)
	if err != nil {
		return BeadComment{}, nativeStoreError(id, err)
	}
	return nativeComment(c), nil
}

// Comments lists id's thread oldest first.
func (s *NativeDoltStore) Comments(id string) ([]BeadComment, error) {
	var res []BeadComment
	err := s.withReadRetry(func(ctx context.Context, storage beadslib.Storage) error {
		cs, err := storage.GetIssueComments(ctx, id)
		if err != nil {
			return nativeStoreError(id, err)
		}
		res = make([]BeadComment, 0, len(cs))
		for _, c := range cs {
			res = append(res, nativeComment(c))
		}
		return nil
	})
	return res, err
}

func nativeComment(c *beadslib.Comment) BeadComment {
	if c == nil {
		return BeadComment{}
	}
	return BeadComment{ID: c.ID, Author: c.Author, Text: c.Text, CreatedAt: c.CreatedAt}
}

// --- MemStore: in-memory thread (tests, file-backed cities) ---

// AddComment appends a comment in memory.
func (m *MemStore) AddComment(id, author, text string) (BeadComment, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.beadExistsLocked(id) {
		return BeadComment{}, fmt.Errorf("commenting on %q: %w", id, ErrNotFound)
	}
	if m.comments == nil {
		m.comments = make(map[string][]BeadComment)
	}
	c := BeadComment{
		ID:        fmt.Sprintf("%s-c%d", id, len(m.comments[id])+1),
		Author:    author,
		Text:      text,
		CreatedAt: time.Now().UTC(),
	}
	m.comments[id] = append(m.comments[id], c)
	return c, nil
}

// Comments lists id's in-memory thread oldest first.
func (m *MemStore) Comments(id string) ([]BeadComment, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.beadExistsLocked(id) {
		return nil, fmt.Errorf("listing comments on %q: %w", id, ErrNotFound)
	}
	return append([]BeadComment{}, m.comments[id]...), nil
}
