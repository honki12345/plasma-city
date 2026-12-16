package api

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/honki12345/plasma-city/internal/api/apierr"
	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
)

// Human-gate review: the dashboard's approve / request-changes decision on a
// `[steps.gate] type="human"` gate bead (await_type=human).
//
//   - approve closes the gate, so the step it blocks becomes ready.
//   - request_changes leaves the gate OPEN (the blocked step stays blocked),
//     records the reason as a comment on the gate and on the fix bead, and
//     reopens the fix bead so its worker picks the card up again.
//
// The metadata keys below are the wire contract the dashboard reads back.
const (
	reviewStateKey  = beadmeta.HumanReviewStateMetadataKey
	reviewReasonKey = beadmeta.HumanReviewReasonMetadataKey
	reviewByKey     = beadmeta.HumanReviewByMetadataKey
	reviewAtKey     = beadmeta.HumanReviewAtMetadataKey
	reviewFixKey    = beadmeta.HumanReviewFixBeadMetadataKey

	reviewApproved         = "approved"
	reviewChangesRequested = "changes_requested"
)

// BeadCommentsInput is the Huma input for GET /v0/city/{cityName}/bead/{id}/comments.
type BeadCommentsInput struct {
	CityScope
	ID string `path:"id" doc:"Bead ID."`
}

// BeadCommentsResponse lists a bead's comment thread, oldest first.
type BeadCommentsResponse struct {
	Comments []beads.BeadComment `json:"comments"`
}

// BeadCommentAddInput is the Huma input for POST /v0/city/{cityName}/bead/{id}/comments.
type BeadCommentAddInput struct {
	CityScope
	ID   string `path:"id" doc:"Bead ID."`
	Body struct {
		Text   string `json:"text" minLength:"1" doc:"Comment text."`
		Author string `json:"author,omitempty" doc:"Comment author (defaults to the store actor)."`
	}
}

// BeadReviewInput is the Huma input for POST /v0/city/{cityName}/bead/{id}/review.
type BeadReviewInput struct {
	CityScope
	ID   string `path:"id" doc:"Human gate bead ID."`
	Body struct {
		Decision string `json:"decision" enum:"approve,request_changes" doc:"approve closes the gate; request_changes keeps it open and sends the card back to its fix bead."`
		Reason   string `json:"reason,omitempty" doc:"Why changes are needed (required for request_changes)."`
		FixBead  string `json:"fix_bead,omitempty" doc:"Bead to reopen for request_changes. Default: the newest fix step on the gate's card, else its implement step."`
		Author   string `json:"author,omitempty" doc:"Reviewer name recorded on the comment and metadata."`
	}
}

// BeadReviewResponse reports what a review did.
type BeadReviewResponse struct {
	Status  string `json:"status" doc:"approved or changes_requested."`
	Gate    string `json:"gate" doc:"Gate bead ID."`
	FixBead string `json:"fix_bead,omitempty" doc:"Bead reopened for changes."`
}

func (s *Server) humaHandleBeadComments(_ context.Context, input *BeadCommentsInput) (*IndexOutput[BeadCommentsResponse], error) {
	store, _, err := s.resolveBeadOwner(input.ID)
	if err != nil {
		return nil, err
	}
	c, ok := beads.CommenterFor(store)
	if !ok {
		return nil, apierr.NotImplemented.Msg(beads.ErrCommentsUnsupported.Error())
	}
	list, err := c.Comments(input.ID)
	if err != nil {
		return nil, apierr.Internal.Msg(err.Error())
	}
	if list == nil {
		list = []beads.BeadComment{}
	}
	return &IndexOutput[BeadCommentsResponse]{Index: s.latestIndex(), Body: BeadCommentsResponse{Comments: list}}, nil
}

func (s *Server) humaHandleBeadCommentAdd(_ context.Context, input *BeadCommentAddInput) (*IndexOutput[beads.BeadComment], error) {
	text := strings.TrimSpace(input.Body.Text)
	if text == "" {
		return nil, apierr.InvalidRequest.Msg("comment text is required")
	}
	store, _, err := s.resolveBeadOwner(input.ID)
	if err != nil {
		return nil, err
	}
	c, ok := beads.CommenterFor(store)
	if !ok {
		return nil, apierr.NotImplemented.Msg(beads.ErrCommentsUnsupported.Error())
	}
	added, err := c.AddComment(input.ID, strings.TrimSpace(input.Body.Author), text)
	if err != nil {
		return nil, apierr.Internal.Msg(err.Error())
	}
	return &IndexOutput[beads.BeadComment]{Index: s.latestIndex(), Body: added}, nil
}

// isHumanGate reports whether b is a human gate: await_type=human, or a
// formula gate compiled before await_type was persisted ("Gate: human …").
func isHumanGate(b beads.Bead) bool {
	if b.Type != "gate" {
		return false
	}
	if b.AwaitType != "" {
		return b.AwaitType == "human"
	}
	return strings.HasPrefix(b.Title, "Gate: human")
}

func (s *Server) humaHandleBeadReview(_ context.Context, input *BeadReviewInput) (*BeadReviewResponseOutput, error) {
	gateID := input.ID
	store, gate, err := s.resolveBeadOwner(gateID)
	if err != nil {
		return nil, err
	}
	if !isHumanGate(gate) {
		return nil, apierr.InvalidRequest.Msg("bead " + gateID + " is not a human gate")
	}
	if gate.Status == "closed" {
		return nil, apierr.ConflictWrongState.Msg("conflict: gate " + gateID + " is already closed")
	}
	author := strings.TrimSpace(input.Body.Author)
	if author == "" {
		author = "human"
	}
	now := time.Now().UTC().Format(time.RFC3339)
	commenter, canComment := beads.CommenterFor(store)
	out := &BeadReviewResponseOutput{}
	out.Body.Gate = gateID

	switch input.Body.Decision {
	case "approve":
		note := "승인: " + author
		if r := strings.TrimSpace(input.Body.Reason); r != "" {
			note += " — " + r
		}
		if canComment {
			if _, err := commenter.AddComment(gateID, author, note); err != nil {
				return nil, apierr.Internal.Msg(err.Error())
			}
		}
		if err := store.SetMetadataBatch(gateID, map[string]string{
			reviewStateKey: reviewApproved, reviewByKey: author, reviewAtKey: now, "close_reason": note,
		}); err != nil {
			return nil, apierr.Internal.Msg(err.Error())
		}
		if err := store.Close(gateID); err != nil {
			return nil, apierr.Internal.Msg(err.Error())
		}
		out.Body.Status = reviewApproved
		return out, nil

	case "request_changes":
		reason := strings.TrimSpace(input.Body.Reason)
		if reason == "" {
			return nil, apierr.InvalidRequest.Msg("reason is required for request_changes")
		}
		fixID := strings.TrimSpace(input.Body.FixBead)
		if fixID == "" {
			fixID = findFixBead(store, gate)
		}
		if fixID == "" {
			return nil, apierr.InvalidRequest.Msg("fix_bead is required: no fix or implement step found on this card")
		}
		if fixID == gateID {
			return nil, apierr.InvalidRequest.Msg("fix_bead must not be the gate itself")
		}
		fixStore, fix, err := s.resolveBeadOwner(fixID)
		if err != nil {
			return nil, err
		}
		if !canComment {
			return nil, apierr.NotImplemented.Msg(beads.ErrCommentsUnsupported.Error())
		}
		note := "수정 요청(" + author + "): " + reason
		if _, err := commenter.AddComment(gateID, author, note); err != nil {
			return nil, apierr.Internal.Msg(err.Error())
		}
		if fc, ok := beads.CommenterFor(fixStore); ok {
			if _, err := fc.AddComment(fixID, author, note+"\n(관문 "+gateID+")"); err != nil {
				return nil, apierr.Internal.Msg(err.Error())
			}
		}
		if err := store.SetMetadataBatch(gateID, map[string]string{
			reviewStateKey: reviewChangesRequested, reviewReasonKey: reason,
			reviewByKey: author, reviewAtKey: now, reviewFixKey: fixID,
		}); err != nil {
			return nil, apierr.Internal.Msg(err.Error())
		}
		if fix.Status == "closed" {
			if err := fixStore.Reopen(fixID); err != nil && !errors.Is(err, beads.ErrNotFound) {
				return nil, apierr.Internal.Msg(err.Error())
			}
		}
		if err := fixStore.SetMetadataBatch(fixID, map[string]string{
			reviewStateKey: reviewChangesRequested, reviewReasonKey: reason,
			reviewByKey: author, reviewAtKey: now, beadmeta.HumanReviewGateMetadataKey: gateID,
		}); err != nil {
			return nil, apierr.Internal.Msg(err.Error())
		}
		out.Body.Status = reviewChangesRequested
		out.Body.FixBead = fixID
		return out, nil
	}
	return nil, apierr.InvalidRequest.Msg("decision must be approve or request_changes")
}

// findFixBead picks the bead a change request sends the card back to: the
// newest "fix" step on the gate's card (pc.root_bead_id), else the newest
// "implement" step. Empty when the gate is not part of a formula card.
func findFixBead(store beads.Store, gate beads.Bead) string {
	rootID := strings.TrimSpace(gate.Metadata[beadmeta.RootBeadIDMetadataKey])
	if rootID == "" {
		return ""
	}
	members, err := store.List(beads.ListQuery{
		Metadata:      map[string]string{beadmeta.RootBeadIDMetadataKey: rootID},
		IncludeClosed: true,
		TierMode:      beads.TierBoth,
	})
	if err != nil {
		return ""
	}
	pick := func(step string) string {
		var best beads.Bead
		for _, b := range members {
			if b.ID == gate.ID || b.Type == "gate" {
				continue
			}
			id := b.Metadata[beadmeta.StepIDMetadataKey]
			if id != step && !strings.HasSuffix(id, "."+step) {
				continue
			}
			if best.ID == "" || b.CreatedAt.After(best.CreatedAt) {
				best = b
			}
		}
		return best.ID
	}
	if id := pick("fix"); id != "" {
		return id
	}
	return pick("implement")
}

// BeadReviewResponseOutput wraps BeadReviewResponse for Huma.
type BeadReviewResponseOutput struct {
	Body BeadReviewResponse
}
