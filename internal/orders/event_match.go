package orders

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
)

// metadataFieldPrefix addresses a key inside the payload's "metadata" object.
// Everything after the prefix is the literal metadata key, dots included, so
// "metadata.pc.routed_to" reads metadata["pc.routed_to"].
const metadataFieldPrefix = "metadata."

// EventMatchClause is one parsed on_match clause.
//
// Grammar (one clause per on_match list entry; the list is an OR):
//
//	<field>          the field is present, non-null and not the empty string
//	<field>=<value>  the field equals <value>; strings compare verbatim, any
//	                 other JSON value compares by its compact JSON text
//	                 (true, 3, ...)
//
// <field> is either a top-level payload key without dots ("issue_type",
// "parent", "status") or "metadata.<key>" for a metadata entry.
type EventMatchClause struct {
	Field    string
	Value    string
	HasValue bool
}

// ParseEventMatchClause parses one on_match clause.
func ParseEventMatchClause(clause string) (EventMatchClause, error) {
	field, value, hasValue := strings.Cut(clause, "=")
	field = strings.TrimSpace(field)
	if field == "" {
		return EventMatchClause{}, errors.New("field is required (want <field> or <field>=<value>)")
	}
	if strings.ContainsAny(field, " \t") {
		return EventMatchClause{}, errors.New("field must not contain spaces")
	}
	if strings.HasPrefix(field, metadataFieldPrefix) {
		if field == metadataFieldPrefix {
			return EventMatchClause{}, errors.New("metadata key is required after \"metadata.\"")
		}
	} else if strings.Contains(field, ".") {
		return EventMatchClause{}, errors.New("nested fields other than metadata.<key> are not supported")
	}
	return EventMatchClause{Field: field, Value: value, HasValue: hasValue}, nil
}

// matchesEventPayload reports whether an event payload satisfies at least one
// on_match clause.
//
// The filter only ever skips an event it can positively read as irrelevant.
// It fails OPEN — the event counts as matching, exactly as before on_match
// existed — whenever it cannot judge: no clauses, an empty or non-JSON
// payload, a payload that is not a JSON object, or a clause that does not
// parse (validation rejects those at load; this is the belt for an
// unvalidated Order). The scripts these filters front read the very same
// payload fields, so an event whose readable payload misses every clause is
// one the script would have skipped too.
//
// Bead events carry the bead flat in the payload; older producers nested it
// under "bead". Both shapes are tried, so a mixed stream matches either way.
func matchesEventPayload(payload json.RawMessage, clauses []string) bool {
	if len(clauses) == 0 {
		return true
	}
	trimmed := bytes.TrimSpace(payload)
	if len(trimmed) == 0 {
		return true
	}
	var top map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &top); err != nil || top == nil {
		return true
	}
	objects := []map[string]json.RawMessage{top}
	if nested, ok := top["bead"]; ok {
		var bead map[string]json.RawMessage
		if err := json.Unmarshal(nested, &bead); err == nil && bead != nil {
			objects = append(objects, bead)
		}
	}
	for _, raw := range clauses {
		clause, err := ParseEventMatchClause(raw)
		if err != nil {
			return true
		}
		for _, obj := range objects {
			if clause.matches(obj) {
				return true
			}
		}
	}
	return false
}

func (c EventMatchClause) matches(obj map[string]json.RawMessage) bool {
	raw, ok := lookupEventField(obj, c.Field)
	if !ok {
		return false
	}
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return false
	}
	var s string
	isString := json.Unmarshal(raw, &s) == nil
	if !c.HasValue {
		return !isString || s != ""
	}
	if isString {
		return s == c.Value
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, raw); err != nil {
		return false
	}
	return compact.String() == c.Value
}

func lookupEventField(obj map[string]json.RawMessage, field string) (json.RawMessage, bool) {
	key, isMetadata := strings.CutPrefix(field, metadataFieldPrefix)
	if !isMetadata {
		raw, ok := obj[field]
		return raw, ok
	}
	rawMeta, ok := obj["metadata"]
	if !ok {
		return nil, false
	}
	var meta map[string]json.RawMessage
	if err := json.Unmarshal(rawMeta, &meta); err != nil || meta == nil {
		return nil, false
	}
	raw, ok := meta[key]
	return raw, ok
}
