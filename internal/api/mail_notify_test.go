package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/mail"
)

// notifyingState is a fakeState that records mail-notify requests, standing
// in for the controller's MailNotifier (the CLI's --notify path).
type notifyingState struct {
	*fakeState
	mu    sync.Mutex
	calls []mailNotifyCall
	got   chan mailNotifyCall
}

type mailNotifyCall struct{ recipient, sender, messageID string }

func newNotifyingState(t *testing.T) *notifyingState {
	t.Helper()
	return &notifyingState{fakeState: newFakeState(t), got: make(chan mailNotifyCall, 8)}
}

func (s *notifyingState) NotifyMailRecipient(recipient, sender, messageID string) error {
	call := mailNotifyCall{recipient: recipient, sender: sender, messageID: messageID}
	s.mu.Lock()
	s.calls = append(s.calls, call)
	s.mu.Unlock()
	s.got <- call
	return nil
}

func (s *notifyingState) waitCall(t *testing.T) mailNotifyCall {
	t.Helper()
	select {
	case call := <-s.got:
		return call
	case <-time.After(5 * time.Second):
		t.Fatal("no mail notify request within 5s")
		return mailNotifyCall{}
	}
}

func (s *notifyingState) assertNoCall(t *testing.T) {
	t.Helper()
	select {
	case call := <-s.got:
		t.Fatalf("unexpected mail notify request: %+v", call)
	case <-time.After(200 * time.Millisecond):
	}
}

func postMail(t *testing.T, h http.Handler, url, body string) mail.Message {
	t.Helper()
	req := newPostRequest(url, bytes.NewBufferString(body))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST %s status = %d, want 201; body: %s", url, rec.Code, rec.Body.String())
	}
	var msg mail.Message
	if err := json.NewDecoder(rec.Body).Decode(&msg); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return msg
}

// The dashboard reply with notify=true requests the agent's turn, like
// `pc mail reply --notify`: recipient = the original sender, the reply's
// sender and ID carried along so the nudge can be withdrawn once read.
func TestMailReplyNotifyRequestsRecipientTurn(t *testing.T) {
	state := newNotifyingState(t)
	orig, err := state.cityMailProv.Send("inbox.planner", "human", "Question", "which one?")
	if err != nil {
		t.Fatal(err)
	}
	h := newTestCityHandler(t, state)

	reply := postMail(t, h, cityURL(state, "/mail/")+orig.ID+"/reply", `{"from":"human","body":"the first","notify":true}`)

	call := state.waitCall(t)
	if call.recipient != "inbox.planner" || call.sender != "human" || call.messageID != reply.ID {
		t.Fatalf("notify = %+v, want recipient inbox.planner, sender human, message %s", call, reply.ID)
	}
}

// Without notify the reply stays a plain mail write (the API default, as the
// CLI default): no turn is requested.
func TestMailReplyWithoutNotifyDoesNotRequestTurn(t *testing.T) {
	state := newNotifyingState(t)
	orig, _ := state.cityMailProv.Send("inbox.planner", "human", "Question", "which one?")
	h := newTestCityHandler(t, state)

	postMail(t, h, cityURL(state, "/mail/")+orig.ID+"/reply", `{"from":"human","body":"the first"}`)
	state.assertNoCall(t)
}

// Like the CLI, notify never targets human — there is no session to wake.
func TestMailReplyNotifySkipsHumanRecipient(t *testing.T) {
	state := newNotifyingState(t)
	orig, _ := state.cityMailProv.Send("human", "inbox.planner", "Plan", "done")
	h := newTestCityHandler(t, state)

	postMail(t, h, cityURL(state, "/mail/")+orig.ID+"/reply", `{"from":"inbox.planner","body":"ok","notify":true}`)
	state.assertNoCall(t)
}

// A replayed reply (same Idempotency-Key) does not request a second turn.
func TestMailReplyNotifyNotRepeatedOnIdempotentReplay(t *testing.T) {
	state := newNotifyingState(t)
	orig, _ := state.cityMailProv.Send("inbox.planner", "human", "Question", "which one?")
	h := newTestCityHandler(t, state)

	body := `{"from":"human","body":"the first","notify":true}`
	for i := 0; i < 2; i++ {
		rec := postIdempotent(t, h, cityURL(state, "/mail/")+orig.ID+"/reply", "reply-notify-1", body)
		if rec.Code != http.StatusCreated {
			t.Fatalf("reply %d status = %d; body %s", i, rec.Code, rec.Body.String())
		}
	}
	state.waitCall(t)
	state.assertNoCall(t)
}

// New mail can ask for the same turn request (pc mail send --notify).
func TestMailSendNotifyRequestsRecipientTurn(t *testing.T) {
	state := newNotifyingState(t)
	h := newTestCityHandler(t, state)

	sent := postMail(t, h, cityURL(state, "/mail"), `{"from":"human","to":"worker","subject":"Hi","body":"hello","notify":true}`)

	call := state.waitCall(t)
	if call.recipient != sent.To || call.messageID != sent.ID {
		t.Fatalf("notify = %+v, want recipient %s message %s", call, sent.To, sent.ID)
	}
}

// A state that cannot request turns still accepts the reply.
func TestMailReplyNotifyWithoutNotifierStillReplies(t *testing.T) {
	state := newFakeState(t)
	orig, _ := state.cityMailProv.Send("inbox.planner", "human", "Question", "which one?")
	h := newTestCityHandler(t, state)

	postMail(t, h, cityURL(state, "/mail/")+orig.ID+"/reply", `{"from":"human","body":"the first","notify":true}`)
}
