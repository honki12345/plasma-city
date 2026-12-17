package api

import (
	"testing"

	"github.com/honki12345/plasma-city/internal/config"
)

func TestSuggestMailSubjectFallsBackToShortenedBody(t *testing.T) {
	got, byAI := suggestMailSubject(nil, "  탭 줄 위아래 여백이\n너무 넓어요  ", "")
	if byAI || got != "탭 줄 위아래 여백이 너무 넓어요" {
		t.Fatalf("got %q ai=%v", got, byAI)
	}
	if got, _ := suggestMailSubject(nil, "   ", ""); got != "" {
		t.Fatalf("empty body gave %q", got)
	}
}

func TestSuggestMailSubjectUsesProviderFirstLine(t *testing.T) {
	p := &config.ResolvedProvider{Command: "sh", PrintArgs: []string{"-c", `printf '"탭 줄 여백 확인 요청"\n설명 줄'`, "x"}}
	got, byAI := suggestMailSubject(p, "탭 줄 위아래 여백이 너무 넓어요. 확인 부탁드려요.", "")
	if !byAI || got != "탭 줄 여백 확인 요청" {
		t.Fatalf("got %q ai=%v", got, byAI)
	}
}
