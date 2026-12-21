package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

func TestMailThreadAttrsApplyPriorityAndTags(t *testing.T) {
	st := mailThreadAttrsFor(t.TempDir())
	urgent := "긴급"
	a, err := st.Apply("thread-1", MailThreadAttrsPatch{Priority: &urgent, AddTags: []string{" #배포 ", "메일 화면", "배포"}})
	if err != nil {
		t.Fatal(err)
	}
	if a.Priority != MailPriorityUrgent || strings.Join(a.Tags, "|") != "배포|메일 화면" {
		t.Fatalf("got %+v", a)
	}
	normal := "normal"
	a, err = st.Apply("thread-1", MailThreadAttrsPatch{Priority: &normal})
	if err != nil || a.Priority != "" || len(a.Tags) != 2 {
		t.Fatalf("normal keeps tags, clears priority: %+v %v", a, err)
	}
	bad := "asap"
	if _, err := st.Apply("thread-1", MailThreadAttrsPatch{Priority: &bad}); err == nil {
		t.Fatal("unknown priority accepted")
	}
}

func TestMailThreadAttrsPersistAndDropEmpty(t *testing.T) {
	dir := t.TempDir()
	st := &mailThreadAttrStore{path: filepath.Join(dir, ".pc", mailThreadAttrsFile), inflight: map[string]bool{}}
	high := "high"
	if _, err := st.Apply("thread-1", MailThreadAttrsPatch{Priority: &high, AddTags: []string{"첨부"}}); err != nil {
		t.Fatal(err)
	}
	again := &mailThreadAttrStore{path: st.path, inflight: map[string]bool{}}
	got, err := again.Get("thread-1")
	if err != nil || got.Priority != MailPriorityHigh || len(got.Tags) != 1 {
		t.Fatalf("not persisted: %+v %v", got, err)
	}
	normal := ""
	if _, err := again.Apply("thread-1", MailThreadAttrsPatch{Priority: &normal, RemoveTags: []string{"첨부"}}); err != nil {
		t.Fatal(err)
	}
	all, _, _ := again.All()
	if _, ok := all["thread-1"]; ok {
		t.Fatalf("a conversation with nothing left should not be kept: %+v", all)
	}
}

func TestMailThreadAutoTagsRespectRemoved(t *testing.T) {
	st := mailThreadAttrsFor(t.TempDir())
	if err := st.addAutoTags("thread-1", []string{"배포", "대시보드 끊김", "첨부", "모델 설정"}, false); err != nil {
		t.Fatal(err)
	}
	a, _ := st.Get("thread-1")
	if strings.Join(a.Tags, "|") != "배포|대시보드 끊김|첨부" || len(a.AutoTags) != 3 || !a.AutoTagged {
		t.Fatalf("at most three automatic tags: %+v", a)
	}
	a, _ = st.Apply("thread-1", MailThreadAttrsPatch{RemoveTags: []string{"배포"}})
	if containsFold(a.Tags, "배포") || !containsFold(a.RemovedTags, "배포") {
		t.Fatalf("removed automatic tag must be remembered: %+v", a)
	}
	if st.needsAutoTag("thread-1") {
		t.Fatal("already tagged conversation queued again")
	}
	// A later automatic run (e.g. after a reset) never brings the removed tag back.
	if err := st.addAutoTags("thread-1", []string{"배포", "CI"}, false); err != nil {
		t.Fatal(err)
	}
	a, _ = st.Get("thread-1")
	if containsFold(a.Tags, "배포") || !containsFold(a.Tags, "CI") {
		t.Fatalf("removed tag came back: %+v", a)
	}
	// Adding it by hand clears the memory.
	a, _ = st.Apply("thread-1", MailThreadAttrsPatch{AddTags: []string{"배포"}})
	if !containsFold(a.Tags, "배포") || containsFold(a.RemovedTags, "배포") {
		t.Fatalf("manual add should win: %+v", a)
	}
}

func TestMailThreadAutoTagFailureRetriesLater(t *testing.T) {
	st := mailThreadAttrsFor(t.TempDir())
	now := time.Date(2026, 12, 19, 1, 0, 0, 0, time.UTC)
	old := nowMailThreadAttrs
	nowMailThreadAttrs = func() time.Time { return now }
	t.Cleanup(func() { nowMailThreadAttrs = old })
	if err := st.addAutoTags("thread-1", nil, true); err != nil {
		t.Fatal(err)
	}
	if st.needsAutoTag("thread-1") {
		t.Fatal("retried right after a failure")
	}
	now = now.Add(mailAutoTagRetryAfter)
	if !st.needsAutoTag("thread-1") {
		t.Fatal("never retried after a failure")
	}
}

func TestParseMailTagsDropsStageWordsAndReusesExisting(t *testing.T) {
	got := parseMailTags("결정, 메일 화면, cI, 배포, 첨부\n설명", []string{"CI"})
	if strings.Join(got, "|") != "메일 화면|CI|배포" {
		t.Fatalf("got %q", got)
	}
}

// ca-fbrw6d: a tag is at most eight characters besides spaces, using only
// Korean or English letters, digits, spaces and hyphens; anything else is
// refused, not cut short.
func TestMailTagRule(t *testing.T) {
	ok := []string{"배포", "메일 화면", "CI", "GitHub 웹훅", "끝 메일 발송", "warm-up", "Go 빌드 캐시", "#첨부", "\"배포\""}
	for _, in := range ok {
		if normalizeMailTag(in) == "" {
			t.Errorf("%q should be a tag", in)
		}
	}
	bad := []string{
		`Maybe "루프 표시". I'll go w`, // thinking aloud
		"진행 탭.대시보드 속도",             // two tags glued with a dot
		"beads 작업 쪼개기",             // 10 characters
		"doctor check",
		"배포!", "메일:화면", "、",
	}
	for _, in := range bad {
		if got := normalizeMailTag(in); got != "" {
			t.Errorf("%q should be refused, got %q", in, got)
		}
	}
	if got := parseMailTags(`Maybe "루프 표시". I'll go w, 진행 탭.대시보드 속도, 루프 표시`, nil); strings.Join(got, "|") != "루프 표시" {
		t.Fatalf("automatic tags should keep only rule-following ones: %q", got)
	}
	if !strings.Contains(mailTagsPrompt, "2 to 8 characters") {
		t.Fatal("prompt should ask for 2 to 8 character keywords")
	}
}

func TestMailThreadAttrsManualTagRule(t *testing.T) {
	st := mailThreadAttrsFor(t.TempDir())
	if _, err := st.Apply("thread-1", MailThreadAttrsPatch{AddTags: []string{"배포", "아주 긴 태그 이름입니다"}}); err != errInvalidMailTag {
		t.Fatalf("want errInvalidMailTag, got %v", err)
	}
	if a, _ := st.Get("thread-1"); len(a.Tags) != 0 {
		t.Fatalf("a refused request must change nothing: %+v", a)
	}
}

func TestMailThreadAttrsDropsSavedInvalidTags(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, ".pc", mailThreadAttrsFile)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	legacy := `{"threads":{
	 "t1":{"tags":["진행 탭","Maybe \"루프 표시\". I'll go w"],"auto_tags":["진행 탭","Maybe \"루프 표시\". I'll go w"],"auto_tagged":true},
	 "t2":{"tags":["진행 탭.대시보드 속도"],"auto_tags":["진행 탭.대시보드 속도"],"removed_tags":["beads 작업 쪼개기"],"auto_tagged":true}
	}}`
	if err := os.WriteFile(path, []byte(legacy), 0o644); err != nil {
		t.Fatal(err)
	}
	st := &mailThreadAttrStore{path: path, inflight: map[string]bool{}}
	all, tags, err := st.All()
	if err != nil {
		t.Fatal(err)
	}
	if a := all["t1"]; strings.Join(a.Tags, "|") != "진행 탭" || strings.Join(a.AutoTags, "|") != "진행 탭" {
		t.Fatalf("t1 should keep only the valid tag: %+v", a)
	}
	if a := all["t2"]; len(a.Tags) != 0 || len(a.AutoTags) != 0 || len(a.RemovedTags) != 0 || !a.AutoTagged {
		t.Fatalf("t2 should lose its invalid tags but stay tagged: %+v", a)
	}
	if strings.Join(tags, "|") != "진행 탭" {
		t.Fatalf("tag list: %q", tags)
	}
	data, _ := os.ReadFile(path)
	if strings.Contains(string(data), "Maybe") || strings.Contains(string(data), "대시보드 속도") {
		t.Fatalf("file should be rewritten without invalid tags: %s", data)
	}
}

func TestSuggestMailTagsWithoutProvider(t *testing.T) {
	if _, err := suggestMailTags(nil, "body", nil, ""); err == nil {
		t.Fatal("expected an error without a provider")
	}
	if _, err := suggestMailTags(&config.ResolvedProvider{}, "body", nil, ""); err == nil {
		t.Fatal("expected an error without print args")
	}
}

func TestMailThreadAttrsHTTP(t *testing.T) {
	state := newFakeState(t)
	h := newTestCityHandler(t, state)

	req := newPostRequest(cityURL(state, "/mail/thread-attrs"),
		strings.NewReader(`{"thread":"thread-1","priority":"urgent","add_tags":["배포"]}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("update: %d %s", rec.Code, rec.Body.String())
	}

	// A tag that cleans to nothing must reject the entire update.
	req = newPostRequest(cityURL(state, "/mail/thread-attrs"),
		strings.NewReader(`{"thread":"thread-1","priority":"low","add_tags":["점검","###"]}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("empty cleaned tag: %d %s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", cityURL(state, "/mail/thread-attrs"), nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Threads map[string]MailThreadAttrs `json:"threads"`
		Tags    []string                   `json:"tags"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	thread := body.Threads["thread-1"]
	if thread.Priority != MailPriorityUrgent || len(thread.Tags) != 1 || thread.Tags[0] != "배포" ||
		len(body.Tags) != 1 || body.Tags[0] != "배포" {
		t.Fatalf("got %s", rec.Body.String())
	}
	if _, err := os.Stat(filepath.Join(state.CityPath(), ".pc", mailThreadAttrsFile)); err != nil {
		t.Fatalf("file not written: %v", err)
	}

	req = newPostRequest(cityURL(state, "/mail/thread-attrs"), strings.NewReader(`{"thread":"thread-1","priority":"asap"}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad priority: %d %s", rec.Code, rec.Body.String())
	}

	req = newPostRequest(cityURL(state, "/mail/thread-attrs"), strings.NewReader(`{"thread":"thread-1","add_tags":["진행 탭.대시보드 속도"]}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad tag: %d %s", rec.Code, rec.Body.String())
	}
}

func TestMailThreadAutoTagHTTPTagsFromConversation(t *testing.T) {
	state := newFakeState(t)
	sent, err := state.cityMailProv.Send("mayor", "human", "메일 첨부 미리보기 고쳐 줘", "첨부한 그림이 메일 화면에서 잘려 보여요")
	if err != nil {
		t.Fatal(err)
	}
	seen := make(chan string, 1)
	old := suggestMailTagsFunc
	suggestMailTagsFunc = func(_ *config.ResolvedProvider, text string, _ []string, _ string) ([]string, error) {
		seen <- text
		return []string{"첨부", "메일 화면"}, nil
	}
	t.Cleanup(func() { suggestMailTagsFunc = old })
	h := newTestCityHandler(t, state)
	key := sent.ThreadID
	if key == "" {
		key = "mail:" + sent.ID
	}
	req := newPostRequest(cityURL(state, "/mail/thread-attrs/autotag"), strings.NewReader(`{"threads":["`+key+`"]}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"queued":1`) {
		t.Fatalf("autotag: %d %s", rec.Code, rec.Body.String())
	}
	select {
	case text := <-seen:
		if !strings.Contains(text, "첨부한 그림") {
			t.Fatalf("generator did not read the conversation: %q", text)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("automatic tagging never ran")
	}
	st := mailThreadAttrsFor(state.CityPath())
	waitFor(t, 5*time.Second, "automatic tags saved", func() bool {
		a, _ := st.Get(key)
		return a.AutoTagged
	})
	if a, _ := st.Get(key); strings.Join(a.Tags, "|") != "첨부|메일 화면" {
		t.Fatalf("got %+v", a)
	}
}

// 「카드 닫히면 보통」: an urgency set before the conversation's cards all
// closed falls back to normal; one set after the close, or while a card is
// open, stays. Tags are kept.
func TestMailThreadAttrsRelaxClosed(t *testing.T) {
	st := mailThreadAttrsFor(t.TempDir())
	base := time.Date(2026, 12, 19, 1, 0, 0, 0, time.UTC)
	now := base
	old := nowMailThreadAttrs
	nowMailThreadAttrs = func() time.Time { return now }
	t.Cleanup(func() { nowMailThreadAttrs = old })

	urgent, high := "urgent", "high"
	for _, k := range []string{"closed-before", "closed-after", "open"} {
		if _, err := st.Apply(k, MailThreadAttrsPatch{Priority: &urgent, AddTags: []string{"배포"}}); err != nil {
			t.Fatal(err)
		}
	}
	now = base.Add(2 * time.Hour)
	if _, err := st.Apply("closed-after", MailThreadAttrsPatch{Priority: &high}); err != nil {
		t.Fatal(err)
	}
	closedAt := base.Add(time.Hour)
	n, err := st.RelaxClosed(func(thread string) (time.Time, bool) {
		if thread == "open" {
			return time.Time{}, false
		}
		return closedAt, true
	})
	if err != nil || n != 1 {
		t.Fatalf("changed %d, err %v", n, err)
	}
	all, _, _ := st.All()
	if a := all["closed-before"]; a.Priority != "" || strings.Join(a.Tags, "|") != "배포" {
		t.Fatalf("closed-before should be normal with its tag: %+v", a)
	}
	if a := all["closed-after"]; a.Priority != MailPriorityHigh {
		t.Fatalf("urgency set after the close should stay: %+v", a)
	}
	if a := all["open"]; a.Priority != MailPriorityUrgent {
		t.Fatalf("open card keeps urgency: %+v", a)
	}
}

func TestMailThreadAttrsHTTPClosedCardIsNormal(t *testing.T) {
	state := newFakeState(t)
	state.cityBeadStore = beads.NewMemStore()
	old := nowMailThreadAttrs
	nowMailThreadAttrs = func() time.Time { return time.Now().UTC().Add(-time.Hour) }
	t.Cleanup(func() { nowMailThreadAttrs = old })
	h := newTestCityHandler(t, state)

	for _, k := range []string{"thread-closed", "thread-open"} {
		req := newPostRequest(cityURL(state, "/mail/thread-attrs"), strings.NewReader(`{"thread":"`+k+`","priority":"urgent"}`))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("update %s: %d %s", k, rec.Code, rec.Body.String())
		}
	}
	done, err := state.cityBeadStore.Create(beads.Bead{Type: "task", Title: "요청", Metadata: map[string]string{"inbox.thread": "thread-closed"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := state.cityBeadStore.Close(done.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := state.cityBeadStore.Create(beads.Bead{Type: "task", Title: "요청", Metadata: map[string]string{"inbox.thread": "thread-open"}}); err != nil {
		t.Fatal(err)
	}

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", cityURL(state, "/mail/thread-attrs"), nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Threads map[string]MailThreadAttrs `json:"threads"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if _, ok := body.Threads["thread-closed"]; ok {
		t.Fatalf("closed card's conversation should be back to normal: %s", rec.Body.String())
	}
	if body.Threads["thread-open"].Priority != MailPriorityUrgent {
		t.Fatalf("open card's conversation keeps urgency: %s", rec.Body.String())
	}
}
