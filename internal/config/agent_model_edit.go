package config

import (
	"bytes"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/BurntSushi/toml"
	"github.com/honki12345/plasma-city/internal/fsys"
)

// ModelOptionKey is the provider option key that selects an agent's model
// (see the builtin modelOption schema entry).
const ModelOptionKey = "model"

var (
	tomlOptionDefaultsInlineRe = regexp.MustCompile(`^(\s*)option_defaults\s*=\s*\{(.*)\}\s*(#.*)?$`)
	// tomlOptionDefaultsAnyRe matches any spelling of the option_defaults
	// key inside a block (inline table, dotted key, or a multi-line
	// opener). Lines it matches that tomlOptionDefaultsInlineRe does not
	// are refused rather than guessed at.
	tomlOptionDefaultsAnyRe = regexp.MustCompile(`^\s*option_defaults\s*[.=]`)
	modelValueRe            = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$`)
)

// ValidateModelValue reports whether model is an acceptable model id for an
// agent model override. The empty string (clear the override) is valid.
func ValidateModelValue(model string) error {
	if model == "" {
		return nil
	}
	if len(model) > 200 || !modelValueRe.MatchString(model) {
		return fmt.Errorf("invalid model %q: use letters, digits and . _ : / @ + -", model)
	}
	return nil
}

// SetAgentPatchModelForEdit sets (or, when model is "", clears) the
// option_defaults.model override for the agent identified by (dir, name) in
// the [[patches.agent]] block of the on-disk city.toml, preserving every other
// byte -- comments, key order and formatting all survive untouched.
//
//   - When a matching [[patches.agent]] block exists, its single-line
//     option_defaults inline table is rewritten (other keys kept), a new
//     option_defaults line is added after the block's last key line, or the
//     model key (and the line, when it becomes empty) is removed.
//   - When no block exists and model is non-empty, a new
//     [[patches.agent]] block is appended at the end of the file.
//
// The result is decoded again and must carry exactly the requested model for
// the target patch; otherwise (and whenever the block cannot be located
// unambiguously, or option_defaults is spelled in a form this edit does not
// understand) it refuses with an error wrapping
// ErrSurgicalAgentEditUnsupported and leaves the file untouched.
func SetAgentPatchModelForEdit(fs fsys.FS, tomlPath string, cfg *City, dir, name, model string) error {
	if err := ValidateModelValue(model); err != nil {
		return err
	}
	return writeCityBytesForEdit(fs, tomlPath, cfg, func(existing []byte) ([]byte, error) {
		content, err := setAgentPatchModelBytes(existing, dir, name, model)
		if err != nil {
			return nil, fmt.Errorf("%w: %s: %w", ErrSurgicalAgentEditUnsupported, tomlPath, err)
		}
		if err := verifyAgentPatchModel(content, dir, name, model); err != nil {
			return nil, fmt.Errorf("%w: %s: %w", ErrSurgicalAgentEditUnsupported, tomlPath, err)
		}
		return content, nil
	})
}

// setAgentPatchModelBytes is the pure byte transform behind
// SetAgentPatchModelForEdit.
func setAgentPatchModelBytes(existing []byte, dir, name, model string) ([]byte, error) {
	lines := strings.Split(string(existing), "\n")
	start, end, ok := findTOMLArrayBlock(lines, "[[patches.agent]]", name, dir)
	if !ok {
		if countTOMLArrayBlocks(lines, "[[patches.agent]]", name, dir) > 1 {
			return nil, fmt.Errorf("more than one [[patches.agent]] block for %q", name)
		}
		if model == "" {
			return existing, nil
		}
		return appendBlock(existing, agentPatchModelBlock(dir, name, model)), nil
	}
	if end < len(lines) && strings.HasPrefix(strings.TrimSpace(lines[end]), "[patches.agent.") {
		return nil, fmt.Errorf("[[patches.agent]] block for %q has a sub-table; edit it directly", name)
	}

	lineIdx := -1
	for i := start; i < end; i++ {
		if !tomlOptionDefaultsAnyRe.MatchString(lines[i]) {
			continue
		}
		if lineIdx >= 0 || !tomlOptionDefaultsInlineRe.MatchString(lines[i]) {
			return nil, fmt.Errorf("[[patches.agent]] block for %q spells option_defaults in a form this edit does not handle; edit it directly", name)
		}
		lineIdx = i
	}

	out := make([]string, 0, len(lines)+1)
	if lineIdx < 0 {
		if model == "" {
			return existing, nil
		}
		insertAt := lastKeyLineIndex(lines, start, end)
		out = append(out, lines[:insertAt+1]...)
		out = append(out, formatOptionDefaultsLine("", map[string]string{ModelOptionKey: model}, ""))
		out = append(out, lines[insertAt+1:]...)
		return []byte(strings.Join(out, "\n")), nil
	}

	m := tomlOptionDefaultsInlineRe.FindStringSubmatch(lines[lineIdx])
	values, err := parseInlineStringTable(m[2])
	if err != nil {
		return nil, fmt.Errorf("[[patches.agent]] block for %q: option_defaults: %w", name, err)
	}
	if model == "" {
		delete(values, ModelOptionKey)
	} else {
		values[ModelOptionKey] = model
	}
	if len(values) == 0 && blockOnlyIdentityExcept(lines, start, end, lineIdx) {
		// Nothing but name/dir would remain: drop the whole block, the
		// inverse of the block appendBlock adds for an unpatched agent.
		blockStart := start - 1
		if blockStart > 0 && strings.TrimSpace(lines[blockStart-1]) == "" {
			blockStart--
		}
		out = append(out, lines[:blockStart]...)
		out = append(out, lines[end:]...)
		if end == len(lines) && lines[len(lines)-1] == "" {
			out = append(out, "") // keep the file's final newline
		}
		return []byte(strings.Join(out, "\n")), nil
	}
	out = append(out, lines[:lineIdx]...)
	if len(values) > 0 {
		out = append(out, formatOptionDefaultsLine(m[1], values, m[3]))
	}
	out = append(out, lines[lineIdx+1:]...)
	return []byte(strings.Join(out, "\n")), nil
}

// blockOnlyIdentityExcept reports whether every line in [start, end) other
// than skip is blank or a name/dir identity line.
func blockOnlyIdentityExcept(lines []string, start, end, skip int) bool {
	for i := start; i < end; i++ {
		if i == skip || strings.TrimSpace(lines[i]) == "" {
			continue
		}
		if !tomlNameLineRe.MatchString(lines[i]) && !tomlDirLineRe.MatchString(lines[i]) {
			return false
		}
	}
	return true
}

// countTOMLArrayBlocks counts the array-of-tables blocks introduced by header
// whose name/dir match. It mirrors findTOMLArrayBlock's matching (blocks with
// a rig key never match) so callers can tell "absent" from "ambiguous".
func countTOMLArrayBlocks(lines []string, header, targetName, targetDir string) int {
	count := 0
	for i, line := range lines {
		if strings.TrimSpace(line) != header {
			continue
		}
		end := len(lines)
		for j := i + 1; j < len(lines); j++ {
			if strings.HasPrefix(strings.TrimSpace(lines[j]), "[") {
				end = j
				break
			}
		}
		if _, _, ok := findTOMLArrayBlock(lines[i:end], header, targetName, targetDir); ok {
			count++
		}
	}
	return count
}

// lastKeyLineIndex returns the index of the last line in [start, end) that is
// neither blank nor a comment, or start-1 when there is none. Trailing
// comments in a block's range usually introduce the next block, so new keys
// go right after the last real key.
func lastKeyLineIndex(lines []string, start, end int) int {
	last := start - 1
	for i := start; i < end; i++ {
		t := strings.TrimSpace(lines[i])
		if t != "" && !strings.HasPrefix(t, "#") {
			last = i
		}
	}
	return last
}

// parseInlineStringTable decodes the body of a TOML inline table whose values
// are all strings (the shape of option_defaults).
func parseInlineStringTable(body string) (map[string]string, error) {
	var doc struct {
		T map[string]string `toml:"t"`
	}
	if _, err := toml.Decode("t = {"+body+"}", &doc); err != nil {
		return nil, err
	}
	if doc.T == nil {
		doc.T = map[string]string{}
	}
	return doc.T, nil
}

// formatOptionDefaultsLine renders option_defaults as a single-line inline
// table, model first and the remaining keys sorted, keeping indent and any
// trailing comment.
func formatOptionDefaultsLine(indent string, values map[string]string, comment string) string {
	keys := make([]string, 0, len(values))
	for k := range values {
		if k != ModelOptionKey {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	if _, ok := values[ModelOptionKey]; ok {
		keys = append([]string{ModelOptionKey}, keys...)
	}
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, tomlInlineKey(k)+" = "+strconv.Quote(values[k]))
	}
	line := indent + "option_defaults = { " + strings.Join(parts, ", ") + " }"
	if comment != "" {
		line += "  " + comment
	}
	return line
}

var tomlBareKeyRe = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

func tomlInlineKey(k string) string {
	if tomlBareKeyRe.MatchString(k) {
		return k
	}
	return strconv.Quote(k)
}

// agentPatchModelBlock renders a new [[patches.agent]] block that only sets
// the model override.
func agentPatchModelBlock(dir, name, model string) []byte {
	var b bytes.Buffer
	b.WriteString("[[patches.agent]]\n")
	if dir != "" {
		b.WriteString("dir = " + strconv.Quote(dir) + "\n")
	}
	b.WriteString("name = " + strconv.Quote(name) + "\n")
	b.WriteString(formatOptionDefaultsLine("", map[string]string{ModelOptionKey: model}, "") + "\n")
	return b.Bytes()
}

// verifyAgentPatchModel decodes content and checks that the [[patches.agent]]
// entry for (dir, name) carries exactly the requested model override.
func verifyAgentPatchModel(content []byte, dir, name, model string) error {
	var doc struct {
		Patches struct {
			Agents []AgentPatch `toml:"agent"`
		} `toml:"patches"`
	}
	if _, err := toml.Decode(string(content), &doc); err != nil {
		return fmt.Errorf("edited city.toml does not parse: %w", err)
	}
	got := ""
	for _, p := range doc.Patches.Agents {
		if p.Rig == "" && p.Dir == dir && p.Name == name {
			got = p.OptionDefaults[ModelOptionKey]
		}
	}
	if got != model {
		return fmt.Errorf("edited city.toml has model %q for %q, want %q", got, name, model)
	}
	return nil
}
