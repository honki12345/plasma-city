package api

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/config"
)

const (
	titleGenerateTimeout = 15 * time.Second
	titleMaxTruncateLen  = 80
	titlePrompt          = `Summarize the following user message as a short conversation title (under 10 words). Output ONLY the title text, nothing else.

Message: `
)

// generateAndSetTitle runs a one-shot provider subprocess to generate a
// short title from the user's message, then updates the bead. On failure
// (unsupported provider, timeout, subprocess error) it falls back to a
// truncated version of the message.
func generateAndSetTitle(store beads.SessionStore, beadID string, provider *config.ResolvedProvider, message, workDir string) {
	title := generateTitle(provider, message, workDir)
	title = strings.TrimSpace(title)
	if title == "" {
		return
	}
	_ = store.Update(beadID, beads.UpdateOpts{Title: &title})
}

// generateTitle invokes the provider in one-shot mode and returns a title.
// Falls back to truncating the message if the provider doesn't support
// PrintArgs or the subprocess fails.
func generateTitle(provider *config.ResolvedProvider, message, workDir string) string {
	return generateTitleWithPrompt(provider, titlePrompt, message, workDir, titleGenerateTimeout)
}

// mailSubjectPrompt asks for a mail subject in the body's language (the
// dashboard's 「제목 제안」).
// mailSubjectTimeout is longer than the session-title one: an agent CLI such as
// Pi takes 15-20s to start and answer once, and the person is waiting on it.
const mailSubjectTimeout = 30 * time.Second

const mailSubjectPrompt = `Write a short subject line for the following mail body, in the same language as the body (Korean body → Korean subject, about 10-30 characters). Name the concrete thing being asked or reported. Output ONLY the subject text, no quotes, nothing else.
Body: `

// suggestMailSubject returns a subject for a mail body and whether the
// provider produced it (false = the body was cut short instead).
func suggestMailSubject(provider *config.ResolvedProvider, body, workDir string) (string, bool) {
	body = strings.TrimSpace(body)
	if body == "" {
		return "", false
	}
	cut := truncateTitle(body)
	got := strings.TrimSpace(generateTitleWithPrompt(provider, mailSubjectPrompt, body, workDir, mailSubjectTimeout))
	got = strings.Trim(strings.SplitN(got, "\n", 2)[0], " \"'「」")
	if got == "" || got == cut {
		return cut, false
	}
	return got, true
}

func generateTitleWithPrompt(provider *config.ResolvedProvider, prompt, message, workDir string, timeout time.Duration) string {
	if provider == nil || len(provider.PrintArgs) == 0 {
		return truncateTitle(message)
	}

	// Build args: <provider_args> <model_args> <print_args> <prompt+message>
	var args []string
	args = append(args, provider.Args...)
	if modelArgs := provider.TitleModelFlagArgs(); len(modelArgs) > 0 {
		args = append(args, modelArgs...)
	}
	args = append(args, provider.PrintArgs...)
	args = append(args, prompt+message)

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, provider.Command, args...)
	cmd.Env = oneShotProviderEnv(provider.Env)
	if workDir != "" {
		cmd.Dir = workDir
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		return truncateTitle(message)
	}

	title := strings.TrimSpace(stdout.String())
	if title == "" {
		return truncateTitle(message)
	}
	return title
}

// truncateTitle returns the first ~80 characters of message, breaking at
// a word boundary with an ellipsis appended.
func truncateTitle(message string) string {
	message = strings.TrimSpace(message)
	if message == "" {
		return ""
	}
	// Remove newlines for a clean single-line title.
	message = strings.ReplaceAll(message, "\n", " ")
	message = strings.Join(strings.Fields(message), " ")

	if utf8.RuneCountInString(message) <= titleMaxTruncateLen {
		return message
	}
	// Truncate to titleMaxTruncateLen runes, then back up to word boundary.
	runes := []rune(message)
	truncated := string(runes[:titleMaxTruncateLen])
	if lastSpace := strings.LastIndex(truncated, " "); lastSpace > titleMaxTruncateLen/2 {
		truncated = truncated[:lastSpace]
	}
	return truncated + "..."
}

// MaybeGenerateTitleAsync fires a goroutine to generate a title for the
// session bead if the user provided a message but no explicit title.
// It returns a channel that is closed when the background generation
// completes (or immediately if no generation is needed). Callers in
// short-lived processes (e.g. CLI) should block on the channel before
// exiting; long-lived servers can ignore it.
func MaybeGenerateTitleAsync(store beads.SessionStore, beadID, userTitle, message string, provider *config.ResolvedProvider, workDir string, stderr func(string, ...any)) <-chan struct{} {
	done := make(chan struct{})
	message = strings.TrimSpace(message)
	if message == "" || userTitle != "" {
		close(done)
		return done
	}
	// Set the truncated message as immediate title so there's something
	// meaningful before the model responds.
	if truncated := truncateTitle(message); truncated != "" {
		_ = store.Update(beadID, beads.UpdateOpts{Title: &truncated})
	}
	go func() {
		defer close(done)
		defer func() {
			if r := recover(); r != nil {
				stderr("title generation panic: %v", r)
			}
		}()
		generateAndSetTitle(store, beadID, provider, message, workDir)
	}()
	return done
}

// oneShotProviderEnv is the environment for a one-shot provider run (session
// title, mail subject, mail tags): the controller's own environment plus the
// provider's [providers.<name>].env, so a one-shot run is configured like the
// provider's sessions (for example a memory plugin switched off there stays
// off here). Provider keys win; exec keeps the last duplicate.
func oneShotProviderEnv(providerEnv map[string]string) []string {
	env := os.Environ()
	if len(providerEnv) == 0 {
		return env
	}
	keys := make([]string, 0, len(providerEnv))
	for k := range providerEnv {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		env = append(env, k+"="+providerEnv[k])
	}
	return env
}
