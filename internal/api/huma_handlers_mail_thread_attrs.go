package api

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/honki12345/plasma-city/internal/api/apierr"
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/mail"
)

// Conversation urgency and topic tags for the dashboard mail screen. See
// mail_thread_attrs.go for the model.

// MailThreadAttrsListInput is the Huma input for GET /v0/city/{cityName}/mail/thread-attrs.
type MailThreadAttrsListInput struct {
	CityScope
}

// MailThreadAttrsListOutput lists every conversation that has attributes.
type MailThreadAttrsListOutput struct {
	Body struct {
		Threads map[string]MailThreadAttrs `json:"threads" doc:"Attributes per conversation key (thread_id, or mail:<id> for a message without a thread)."`
		Tags    []string                   `json:"tags" doc:"Every tag name in use, most used first."`
	}
}

// MailThreadAttrsUpdateInput is the Huma input for POST /v0/city/{cityName}/mail/thread-attrs.
type MailThreadAttrsUpdateInput struct {
	CityScope
	Body struct {
		Thread     string   `json:"thread" minLength:"1" doc:"Conversation key: thread_id, or mail:<id> for a message without a thread."`
		Priority   *string  `json:"priority,omitempty" doc:"New urgency: urgent, high, normal, or low. Omit to keep it."`
		AddTags    []string `json:"add_tags,omitempty" doc:"Tags to add (a new name creates the tag)."`
		RemoveTags []string `json:"remove_tags,omitempty" doc:"Tags to remove. A removed automatic tag is never added back automatically."`
	}
}

// MailThreadAttrsUpdateOutput returns the conversation after the change.
type MailThreadAttrsUpdateOutput struct {
	Body struct {
		Thread string          `json:"thread" doc:"Conversation key."`
		Attrs  MailThreadAttrs `json:"attrs" doc:"Attributes after the change."`
	}
}

// MailThreadAutoTagInput is the Huma input for POST /v0/city/{cityName}/mail/thread-attrs/autotag.
type MailThreadAutoTagInput struct {
	CityScope
	Body struct {
		Threads []string `json:"threads" maxItems:"50" doc:"Conversation keys to tag automatically (already tagged ones are skipped)."`
	}
}

// MailThreadAutoTagOutput says how many conversations were queued.
type MailThreadAutoTagOutput struct {
	Body struct {
		Queued int `json:"queued" doc:"Conversations queued for automatic tags; they appear on a later read."`
	}
}

func (s *Server) mailThreadAttrStore() *mailThreadAttrStore {
	return mailThreadAttrsFor(s.state.CityPath())
}

// mailThreadCardMetaKey is the card metadata naming the mail thread the card's
// human conversation runs in (the dashboard's CARD_THREAD_META_KEY).
const mailThreadCardMetaKey = "inbox.thread"

// mailThreadCardsClosedAt reports when the cards of a conversation closed: the
// latest update among the cards whose inbox.thread names it, and true only when
// at least one names it and none is still open. A read error counts as open.
func (s *Server) mailThreadCardsClosedAt(thread string) (time.Time, bool) {
	store := s.state.CityBeadStore()
	if store == nil || strings.HasPrefix(thread, "mail:") {
		return time.Time{}, false
	}
	cards, err := store.List(beads.ListQuery{
		Metadata:      map[string]string{mailThreadCardMetaKey: thread},
		IncludeClosed: true,
	})
	if err != nil {
		return time.Time{}, false
	}
	var latest time.Time
	found := false
	for _, b := range cards {
		if b.Metadata[mailThreadCardMetaKey] != thread {
			continue
		}
		if b.Status != "closed" {
			return time.Time{}, false
		}
		found = true
		at := b.UpdatedAt
		if at.IsZero() {
			at = b.CreatedAt
		}
		if at.After(latest) {
			latest = at
		}
	}
	return latest, found
}

func (s *Server) humaHandleMailThreadAttrsList(_ context.Context, _ *MailThreadAttrsListInput) (*MailThreadAttrsListOutput, error) {
	st := s.mailThreadAttrStore()
	// A closed request's conversation goes back to normal urgency. Best effort:
	// a failed save still lists what is stored.
	_, _ = st.RelaxClosed(s.mailThreadCardsClosedAt)
	threads, tags, err := st.All()
	if err != nil {
		return nil, apierr.Internal.Msg("read mail conversation attributes: " + err.Error())
	}
	out := &MailThreadAttrsListOutput{}
	out.Body.Threads = threads
	out.Body.Tags = tags
	if out.Body.Tags == nil {
		out.Body.Tags = []string{}
	}
	return out, nil
}

func (s *Server) humaHandleMailThreadAttrsUpdate(_ context.Context, input *MailThreadAttrsUpdateInput) (*MailThreadAttrsUpdateOutput, error) {
	thread := strings.TrimSpace(input.Body.Thread)
	if thread == "" {
		return nil, apierr.InvalidRequest.Msg("thread is required")
	}
	attrs, err := s.mailThreadAttrStore().Apply(thread, MailThreadAttrsPatch{
		Priority:   input.Body.Priority,
		AddTags:    input.Body.AddTags,
		RemoveTags: input.Body.RemoveTags,
	})
	if err != nil {
		if errors.Is(err, errInvalidMailPriority) || errors.Is(err, errTooManyMailTags) || errors.Is(err, errInvalidMailTag) {
			return nil, apierr.InvalidRequest.Msg(err.Error())
		}
		return nil, apierr.Internal.Msg("save mail conversation attributes: " + err.Error())
	}
	out := &MailThreadAttrsUpdateOutput{}
	out.Body.Thread = thread
	out.Body.Attrs = attrs
	return out, nil
}

func (s *Server) humaHandleMailThreadAutoTag(_ context.Context, input *MailThreadAutoTagInput) (*MailThreadAutoTagOutput, error) {
	st := s.mailThreadAttrStore()
	provider := s.resolveTitleProvider()
	workDir := s.state.CityPath()
	queued := 0
	for _, raw := range input.Body.Threads {
		thread := strings.TrimSpace(raw)
		if thread == "" {
			continue
		}
		if st.enqueueAutoTag(mailAutoTagJob{
			thread: thread,
			read:   func() (string, error) { return s.readMailConversationText(thread) },
			gen: func(text string, existing []string) ([]string, error) {
				return suggestMailTagsFunc(provider, text, existing, workDir)
			},
		}) {
			queued++
		}
	}
	out := &MailThreadAutoTagOutput{}
	out.Body.Queued = queued
	return out, nil
}

// readMailConversationText reads a conversation from every mail provider.
func (s *Server) readMailConversationText(thread string) (string, error) {
	var msgs []mail.Message
	if id, ok := strings.CutPrefix(thread, "mail:"); ok {
		mp, _, err := s.findMailProviderForMessage(id, "")
		if err != nil {
			return "", err
		}
		m, err := mp.Get(id)
		if err != nil {
			return "", err
		}
		msgs = []mail.Message{m}
	} else {
		for _, mp := range s.state.MailProviders() {
			got, err := mp.Thread(thread)
			if err == nil {
				msgs = append(msgs, got...)
			}
		}
	}
	if len(msgs) == 0 {
		return "", mail.ErrNotFound
	}
	return mailThreadText(msgs), nil
}
