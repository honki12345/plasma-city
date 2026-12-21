package api

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/mail"
)

// Mail conversation attributes: an urgency level and topic tags the dashboard
// keeps per conversation (thread), not per message, so the replies and the next
// mails of the same conversation show them too (the operator's 「안 B」 ·
// plasmacity ca-b69dn). They live beside the mail, in one small JSON file under
// the city's .pc folder, so the mail providers and their exec protocol stay
// untouched. A conversation is keyed the way the dashboard groups rows: the
// message's thread_id, or "mail:<id>" for a message without one.
//
// Tags are topic keywords: at most eight characters not counting spaces, made
// only of Korean or English letters, digits, spaces and hyphens. A longer name
// or one with any other mark is not cut short but refused (an automatic tag is
// dropped, a manual one is a bad request), so a model's thinking aloud or two
// tags glued with a dot never show up as a tag (ca-fbrw6d). Tags already saved
// that break the rule are dropped when the file is read.
//
// When the dashboard first sees a conversation it asks
// for automatic tags: the city's default provider reads the conversation and
// names one to three topics, reusing tag names that already exist. A tag the
// operator removes is remembered and never added back automatically.
//
// Urgency belongs to the open request: when every card whose inbox.thread names
// the conversation is closed, an urgency set before that close falls back to
// normal (the operator's 「카드 닫히면 보통」). An urgency set again after the
// close stays. The fall back is saved, so a settled conversation is not looked
// up again.

const (
	mailThreadAttrsFile = "mail-thread-attrs.json"

	// MailPriorityUrgent and friends are the four urgency levels. Normal is
	// stored as the empty string (the default).
	MailPriorityUrgent = "urgent"
	MailPriorityHigh   = "high"
	MailPriorityNormal = "normal"
	MailPriorityLow    = "low"

	// maxMailTagRunes is the longest tag, counting characters other than spaces.
	maxMailTagRunes      = 8
	maxMailTagsPerThread = 12
	maxAutoTagsPerThread = 3
	// mailAutoTagRetryAfter is how long a failed automatic tagging waits before
	// the next dashboard read may try the same conversation again.
	mailAutoTagRetryAfter = 30 * time.Minute
	// maxMailAutoTagQueue bounds the background queue; extra requests are
	// dropped and picked up again by a later dashboard read.
	maxMailAutoTagQueue = 200
	mailAutoTagWorkers  = 2
)

// MailThreadAttrs is what the dashboard shows for one conversation.
type MailThreadAttrs struct {
	Priority    string    `json:"priority,omitempty" doc:"Urgency: urgent, high, low; empty is normal."`
	PriorityAt  time.Time `json:"priority_at,omitempty,omitzero" doc:"When the urgency was last set; an urgency set before the conversation's cards closed falls back to normal."`
	Tags        []string  `json:"tags,omitempty" doc:"Topic tags shown on the conversation (automatic and manual)."`
	AutoTags    []string  `json:"auto_tags,omitempty" doc:"Which of tags were added automatically."`
	RemovedTags []string  `json:"removed_tags,omitempty" doc:"Automatic tags the operator removed; never added back automatically."`
	AutoTagged  bool      `json:"auto_tagged,omitempty" doc:"Automatic tagging already ran for this conversation."`
	AutoTagTry  time.Time `json:"auto_tag_try,omitempty,omitzero" doc:"Last failed automatic tagging attempt."`
	UpdatedAt   time.Time `json:"updated_at,omitempty,omitzero" doc:"Last change."`
}

func (a MailThreadAttrs) empty() bool {
	return a.Priority == "" && len(a.Tags) == 0 && len(a.RemovedTags) == 0 && !a.AutoTagged && a.AutoTagTry.IsZero()
}

// MailThreadAttrsPatch changes one conversation. Nil Priority leaves it as is.
type MailThreadAttrsPatch struct {
	Priority   *string
	AddTags    []string
	RemoveTags []string
}

// normalizeMailPriority maps accepted spellings to the stored value ("" for
// normal). ok is false for an unknown level.
func normalizeMailPriority(p string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(p)) {
	case MailPriorityUrgent, "1", "긴급":
		return MailPriorityUrgent, true
	case MailPriorityHigh, "2", "높음":
		return MailPriorityHigh, true
	case MailPriorityNormal, "", "3", "보통", "none":
		return "", true
	case MailPriorityLow, "4", "낮음":
		return MailPriorityLow, true
	}
	return "", false
}

// cleanMailTag folds spaces and strips the marks wrapped around a tag name
// (「#배포」, 「"배포"」) without judging what is left.
func cleanMailTag(t string) string {
	t = strings.Join(strings.Fields(t), " ")
	return strings.TrimSpace(strings.Trim(t, " #,·「」\"'`[]()"))
}

// validMailTag reports whether a cleaned tag follows the tag rule: one to
// maxMailTagRunes characters besides spaces, and only Korean or English
// letters, digits, spaces and hyphens.
func validMailTag(t string) bool {
	n := 0
	for _, r := range t {
		switch {
		case r == ' ':
			continue
		case r == '-', r >= '0' && r <= '9', r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', unicode.Is(unicode.Hangul, r):
			n++
		default:
			return false
		}
	}
	return n > 0 && n <= maxMailTagRunes
}

// normalizeMailTag cleans a tag name and checks it against the tag rule; ""
// means unusable (empty, too long, or with a mark the rule does not allow).
func normalizeMailTag(t string) string {
	t = cleanMailTag(t)
	if !validMailTag(t) {
		return ""
	}
	return t
}

// validMailTags keeps the tags that follow the tag rule; changed is true when
// one was dropped.
func validMailTags(list []string) (out []string, changed bool) {
	for _, t := range list {
		if validMailTag(t) {
			out = append(out, t)
		} else {
			changed = true
		}
	}
	return out, changed
}

// dropInvalidTags removes saved tags that break the tag rule (saved before the
// rule existed). It reports whether anything was removed.
func (a *MailThreadAttrs) dropInvalidTags() bool {
	var c1, c2, c3 bool
	a.Tags, c1 = validMailTags(a.Tags)
	a.AutoTags, c2 = validMailTags(a.AutoTags)
	a.RemovedTags, c3 = validMailTags(a.RemovedTags)
	return c1 || c2 || c3
}

func containsFold(list []string, s string) bool {
	for _, v := range list {
		if strings.EqualFold(v, s) {
			return true
		}
	}
	return false
}

func removeFold(list []string, s string) []string {
	out := list[:0:0]
	for _, v := range list {
		if !strings.EqualFold(v, s) {
			out = append(out, v)
		}
	}
	return out
}

// mailThreadAttrStore is the per-city file-backed store.
type mailThreadAttrStore struct {
	path string

	mu      sync.Mutex
	loaded  bool
	threads map[string]MailThreadAttrs

	queueMu  sync.Mutex
	queue    chan mailAutoTagJob
	inflight map[string]bool
}

type mailAutoTagJob struct {
	thread string
	read   func() (string, error)
	gen    func(text string, existing []string) ([]string, error)
}

var (
	mailThreadStoresMu sync.Mutex
	mailThreadStores   = map[string]*mailThreadAttrStore{}
	// nowMailThreadAttrs is the clock (tests replace it).
	nowMailThreadAttrs = func() time.Time { return time.Now().UTC() }
)

// mailThreadAttrsFor returns the store for a city root (one per process).
func mailThreadAttrsFor(cityPath string) *mailThreadAttrStore {
	path := filepath.Join(cityPath, ".pc", mailThreadAttrsFile)
	mailThreadStoresMu.Lock()
	defer mailThreadStoresMu.Unlock()
	st, ok := mailThreadStores[path]
	if !ok {
		st = &mailThreadAttrStore{path: path, inflight: map[string]bool{}}
		mailThreadStores[path] = st
	}
	return st
}

func (st *mailThreadAttrStore) loadLocked() error {
	if st.loaded {
		return nil
	}
	st.threads = map[string]MailThreadAttrs{}
	data, err := os.ReadFile(st.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			st.loaded = true
			return nil
		}
		return err
	}
	var file struct {
		Threads map[string]MailThreadAttrs `json:"threads"`
	}
	if err := json.Unmarshal(data, &file); err != nil {
		return err
	}
	dirty := false
	for k, a := range file.Threads {
		if a.dropInvalidTags() {
			dirty = true
		}
		st.setLocked(k, a)
	}
	st.loaded = true
	if dirty {
		// Best effort: the cleaned tags are what every read sees; the file is
		// rewritten again on the next change if this save fails.
		_ = st.saveLocked()
	}
	return nil
}

func (st *mailThreadAttrStore) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(st.path), 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(struct {
		Threads map[string]MailThreadAttrs `json:"threads"`
	}{st.threads}, "", " ")
	if err != nil {
		return err
	}
	tmp := st.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, st.path)
}

// All returns every conversation's attributes and the known tag names, most
// used first.
func (st *mailThreadAttrStore) All() (map[string]MailThreadAttrs, []string, error) {
	st.mu.Lock()
	defer st.mu.Unlock()
	if err := st.loadLocked(); err != nil {
		return nil, nil, err
	}
	out := make(map[string]MailThreadAttrs, len(st.threads))
	counts := map[string]int{}
	names := map[string]string{}
	for k, v := range st.threads {
		out[k] = v
		for _, t := range v.Tags {
			key := strings.ToLower(t)
			counts[key]++
			if _, ok := names[key]; !ok {
				names[key] = t
			}
		}
	}
	tags := make([]string, 0, len(names))
	for k := range names {
		tags = append(tags, k)
	}
	sort.Slice(tags, func(i, j int) bool {
		if counts[tags[i]] != counts[tags[j]] {
			return counts[tags[i]] > counts[tags[j]]
		}
		return tags[i] < tags[j]
	})
	for i, k := range tags {
		tags[i] = names[k]
	}
	return out, tags, nil
}

// Get returns one conversation's attributes.
func (st *mailThreadAttrStore) Get(thread string) (MailThreadAttrs, error) {
	st.mu.Lock()
	defer st.mu.Unlock()
	if err := st.loadLocked(); err != nil {
		return MailThreadAttrs{}, err
	}
	return st.threads[thread], nil
}

// Apply changes one conversation. A manually added tag that was removed before
// is no longer remembered as removed; a removed automatic tag is remembered.
func (st *mailThreadAttrStore) Apply(thread string, patch MailThreadAttrsPatch) (MailThreadAttrs, error) {
	st.mu.Lock()
	defer st.mu.Unlock()
	if err := st.loadLocked(); err != nil {
		return MailThreadAttrs{}, err
	}
	a := st.threads[thread]
	if patch.Priority != nil {
		p, ok := normalizeMailPriority(*patch.Priority)
		if !ok {
			return MailThreadAttrs{}, errInvalidMailPriority
		}
		a.Priority = p
		a.PriorityAt = time.Time{}
		if p != "" {
			a.PriorityAt = nowMailThreadAttrs()
		}
	}
	for _, raw := range patch.AddTags {
		if t := cleanMailTag(raw); t != "" && !validMailTag(t) {
			return MailThreadAttrs{}, errInvalidMailTag
		}
	}
	for _, raw := range patch.RemoveTags {
		t := cleanMailTag(raw)
		if t == "" || !containsFold(a.Tags, t) {
			continue
		}
		a.Tags = removeFold(a.Tags, t)
		if containsFold(a.AutoTags, t) {
			a.AutoTags = removeFold(a.AutoTags, t)
			if !containsFold(a.RemovedTags, t) {
				a.RemovedTags = append(a.RemovedTags, t)
			}
		}
	}
	for _, raw := range patch.AddTags {
		t := normalizeMailTag(raw)
		if t == "" || containsFold(a.Tags, t) {
			continue
		}
		if len(a.Tags) >= maxMailTagsPerThread {
			return MailThreadAttrs{}, errTooManyMailTags
		}
		a.Tags = append(a.Tags, t)
		a.RemovedTags = removeFold(a.RemovedTags, t)
	}
	a.UpdatedAt = nowMailThreadAttrs()
	st.setLocked(thread, a)
	return a, st.saveLocked()
}

// RelaxClosed returns to normal the urgency of every conversation whose cards
// are all closed, when the urgency was set before they closed. closedAt reports
// when the conversation's cards closed (the latest close) and false while any of
// them is open or none names the conversation. Lookups run outside the lock.
// It reports how many conversations changed.
func (st *mailThreadAttrStore) RelaxClosed(closedAt func(thread string) (time.Time, bool)) (int, error) {
	st.mu.Lock()
	if err := st.loadLocked(); err != nil {
		st.mu.Unlock()
		return 0, err
	}
	var candidates []string
	for k, v := range st.threads {
		if v.Priority != "" {
			candidates = append(candidates, k)
		}
	}
	st.mu.Unlock()
	if len(candidates) == 0 {
		return 0, nil
	}
	closed := map[string]time.Time{}
	for _, k := range candidates {
		if at, ok := closedAt(k); ok {
			closed[k] = at
		}
	}
	if len(closed) == 0 {
		return 0, nil
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	changed := 0
	for k, at := range closed {
		a, ok := st.threads[k]
		if !ok || a.Priority == "" || a.PriorityAt.After(at) {
			continue
		}
		a.Priority = ""
		a.PriorityAt = time.Time{}
		a.UpdatedAt = nowMailThreadAttrs()
		st.setLocked(k, a)
		changed++
	}
	if changed == 0 {
		return 0, nil
	}
	return changed, st.saveLocked()
}

func (st *mailThreadAttrStore) setLocked(thread string, a MailThreadAttrs) {
	if a.empty() {
		delete(st.threads, thread)
		return
	}
	st.threads[thread] = a
}

// addAutoTags records the result of automatic tagging: tags already shown,
// removed by the operator, or over the limit are skipped.
func (st *mailThreadAttrStore) addAutoTags(thread string, tags []string, failed bool) error {
	st.mu.Lock()
	defer st.mu.Unlock()
	if err := st.loadLocked(); err != nil {
		return err
	}
	a := st.threads[thread]
	if failed {
		a.AutoTagTry = nowMailThreadAttrs()
		st.setLocked(thread, a)
		return st.saveLocked()
	}
	added := 0
	for _, raw := range tags {
		t := normalizeMailTag(raw)
		if t == "" || containsFold(a.Tags, t) || containsFold(a.RemovedTags, t) {
			continue
		}
		if added >= maxAutoTagsPerThread || len(a.Tags) >= maxMailTagsPerThread {
			break
		}
		a.Tags = append(a.Tags, t)
		a.AutoTags = append(a.AutoTags, t)
		added++
	}
	a.AutoTagged = true
	a.AutoTagTry = time.Time{}
	a.UpdatedAt = nowMailThreadAttrs()
	st.setLocked(thread, a)
	return st.saveLocked()
}

// needsAutoTag reports whether a conversation still waits for automatic tags.
func (st *mailThreadAttrStore) needsAutoTag(thread string) bool {
	st.mu.Lock()
	defer st.mu.Unlock()
	if err := st.loadLocked(); err != nil {
		return false
	}
	a := st.threads[thread]
	if a.AutoTagged {
		return false
	}
	return a.AutoTagTry.IsZero() || nowMailThreadAttrs().Sub(a.AutoTagTry) >= mailAutoTagRetryAfter
}

// enqueueAutoTag queues a conversation for automatic tagging unless it is
// already tagged, queued, or the queue is full. It reports whether it queued.
func (st *mailThreadAttrStore) enqueueAutoTag(job mailAutoTagJob) bool {
	if !st.needsAutoTag(job.thread) {
		return false
	}
	st.queueMu.Lock()
	defer st.queueMu.Unlock()
	if st.inflight[job.thread] {
		return false
	}
	if st.queue == nil {
		st.queue = make(chan mailAutoTagJob, maxMailAutoTagQueue)
		for i := 0; i < mailAutoTagWorkers; i++ {
			go st.autoTagWorker()
		}
	}
	select {
	case st.queue <- job:
		st.inflight[job.thread] = true
		return true
	default:
		return false
	}
}

func (st *mailThreadAttrStore) autoTagWorker() {
	for job := range st.queue {
		st.runAutoTag(job)
		st.queueMu.Lock()
		delete(st.inflight, job.thread)
		st.queueMu.Unlock()
	}
}

func (st *mailThreadAttrStore) runAutoTag(job mailAutoTagJob) {
	defer func() { _ = recover() }()
	if !st.needsAutoTag(job.thread) {
		return
	}
	text, err := job.read()
	if err != nil || strings.TrimSpace(text) == "" {
		_ = st.addAutoTags(job.thread, nil, true)
		return
	}
	_, existing, _ := st.All()
	tags, err := job.gen(text, existing)
	_ = st.addAutoTags(job.thread, tags, err != nil)
}

var (
	errInvalidMailPriority = errors.New("priority must be urgent, high, normal, or low")
	errTooManyMailTags     = errors.New("too many tags on this conversation")
	errInvalidMailTag      = errors.New("a tag is at most 8 characters besides spaces, using only Korean or English letters, digits, spaces and hyphens")
	errMailTagsNoProvider  = errors.New("no provider for automatic tags")
)

// mailThreadText is what automatic tagging reads: each mail's subject and the
// start of its body, oldest first, capped.
func mailThreadText(msgs []mail.Message) string {
	sort.SliceStable(msgs, func(i, j int) bool { return msgs[i].CreatedAt.Before(msgs[j].CreatedAt) })
	var b strings.Builder
	for _, m := range msgs {
		body := strings.TrimSpace(m.Body)
		if utf8.RuneCountInString(body) > 600 {
			body = string([]rune(body)[:600])
		}
		b.WriteString("Subject: " + strings.TrimSpace(m.Subject) + "\n" + body + "\n---\n")
		if b.Len() > 6000 {
			break
		}
	}
	return b.String()
}

const mailTagsTimeout = 60 * time.Second

const mailTagsPrompt = `Name 1 to 3 topic keywords for the mail conversation below, in the same language as the mail (Korean mail → Korean keywords). Each keyword is one short word or two of 2 to 8 characters (spaces not counted), using only Korean or English letters, digits, spaces and hyphens — no quotes, periods, or other marks. A longer keyword or one with any other mark is thrown away.
A keyword names WHAT the conversation is about (a feature, screen, system, or subject such as 배포, 메일 화면, 대시보드 끊김, 첨부, 모델 설정) — never its stage or kind (do not use 결정, 승인, 질문, 알림, 완료, 답장, 요청, 시안선택, 조사 결과).
When one of these existing tags fits, reuse its exact spelling: %s
Output ONLY the keywords separated by commas, nothing else — no explanation, no thinking aloud.
Conversation:
`

// mailStageWords are kinds of mail, not topics; automatic tags never use them.
var mailStageWords = []string{"결정", "승인", "질문", "알림", "완료", "답장", "요청", "시안선택", "조사 결과", "닫음", "다시 알림", "끝"}

// suggestMailTagsFunc is the automatic tag generator (tests replace it).
var suggestMailTagsFunc = suggestMailTags

// suggestMailTags asks the city's default provider for topic keywords.
func suggestMailTags(provider *config.ResolvedProvider, text string, existing []string, workDir string) ([]string, error) {
	if provider == nil || len(provider.PrintArgs) == 0 {
		return nil, errMailTagsNoProvider
	}
	known := "(none yet)"
	if len(existing) > 0 {
		if len(existing) > 60 {
			existing = existing[:60]
		}
		known = strings.Join(existing, ", ")
	}
	prompt := strings.Replace(mailTagsPrompt, "%s", known, 1)
	got := strings.TrimSpace(generateTitleWithPrompt(provider, prompt, text, workDir, mailTagsTimeout))
	if got == "" || got == truncateTitle(text) {
		return nil, errors.New("provider gave no tags")
	}
	return parseMailTags(got, existing), nil
}

// parseMailTags reads the provider's comma list, maps names onto existing tags
// case-insensitively, and drops stage words.
func parseMailTags(out string, existing []string) []string {
	line := strings.TrimSpace(strings.SplitN(strings.TrimSpace(out), "\n", 2)[0])
	parts := strings.FieldsFunc(line, func(r rune) bool { return r == ',' || r == '、' || r == '·' || r == '/' })
	var tags []string
	for _, p := range parts {
		t := normalizeMailTag(p)
		if t == "" || containsFold(mailStageWords, t) || containsFold(tags, t) {
			continue
		}
		for _, e := range existing {
			if strings.EqualFold(e, t) {
				t = e
				break
			}
		}
		tags = append(tags, t)
		if len(tags) == maxAutoTagsPerThread {
			break
		}
	}
	return tags
}
