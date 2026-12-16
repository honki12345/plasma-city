package beads

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// bdGateTimeout decodes bd's gate `timeout` column. bd serializes the column as
// a time.Duration (integer nanoseconds); a string form ("2h") is accepted too
// so a future bd that emits durations as text still decodes.
type bdGateTimeout time.Duration

func (t *bdGateTimeout) UnmarshalJSON(data []byte) error {
	raw := strings.TrimSpace(string(data))
	if raw == "" || raw == "null" {
		*t = 0
		return nil
	}
	if strings.HasPrefix(raw, "\"") {
		var s string
		if err := json.Unmarshal(data, &s); err != nil {
			return err
		}
		s = strings.TrimSpace(s)
		if s == "" {
			*t = 0
			return nil
		}
		d, err := time.ParseDuration(s)
		if err != nil {
			return fmt.Errorf("parsing gate timeout %q: %w", s, err)
		}
		*t = bdGateTimeout(d)
		return nil
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return fmt.Errorf("parsing gate timeout %s: %w", raw, err)
	}
	*t = bdGateTimeout(n)
	return nil
}

// String renders the timeout as a Go duration string, or "" when unset.
func (t bdGateTimeout) String() string {
	if t <= 0 {
		return ""
	}
	return time.Duration(t).String()
}

// gateAwaitFields is the normalized gate condition a create stamps onto bd's
// await_type/await_id/timeout_ns columns.
type gateAwaitFields struct {
	awaitType string
	awaitID   string
	timeoutNS int64
}

func newGateAwaitFields(awaitType, awaitID, timeout string) (gateAwaitFields, bool, error) {
	f := gateAwaitFields{
		awaitType: strings.TrimSpace(awaitType),
		awaitID:   strings.TrimSpace(awaitID),
	}
	if t := strings.TrimSpace(timeout); t != "" {
		d, err := time.ParseDuration(t)
		if err != nil {
			return gateAwaitFields{}, false, fmt.Errorf("gate timeout %q: %w", t, err)
		}
		if d < 0 {
			return gateAwaitFields{}, false, fmt.Errorf("gate timeout %q must not be negative", t)
		}
		f.timeoutNS = int64(d)
	}
	return f, f.awaitType != "" || f.awaitID != "" || f.timeoutNS > 0, nil
}

// stampGateAwait writes a gate's condition into bd's own gate columns. bd's
// CLI has no create-time flag for await_type (only `bd gate create`, which
// also mints its own blocks edge, and `bd update --await-id`), and `bd create
// --graph` drops the fields, so the condition is stamped with one targeted
// UPDATE — the same bd-sql / embedded-dolt pair ReleaseIfCurrent uses. The
// row may live in either the durable (issues) or ephemeral (wisps) table.
func (s *BdStore) stampGateAwait(id string, f gateAwaitFields) error {
	set := "await_type = " + bdSQLStringLiteral(f.awaitType) +
		", await_id = " + bdSQLStringLiteral(f.awaitID)
	if f.timeoutNS > 0 {
		set += ", timeout_ns = " + strconv.FormatInt(f.timeoutNS, 10)
	}
	idLit := bdSQLStringLiteral(id)
	for _, table := range []string{"issues", "wisps"} {
		query := "UPDATE " + table + " SET " + set + " WHERE id = " + idLit
		rows, err := s.execGateAwaitSQL(query)
		if err != nil {
			return fmt.Errorf("stamping gate await on %s (%s): %w", id, table, err)
		}
		if rows > 0 {
			return nil
		}
	}
	return fmt.Errorf("stamping gate await on %s: %w", id, ErrNotFound)
}

func (s *BdStore) execGateAwaitSQL(query string) (int, error) {
	out, err := s.runBDTransientWriteOutput("sql", "--json", query)
	if err == nil {
		var result struct {
			RowsAffected int `json:"rows_affected"`
		}
		if err := json.Unmarshal(extractJSON(out), &result); err != nil {
			return 0, fmt.Errorf("parsing bd sql result: %w", err)
		}
		return result.RowsAffected, nil
	}
	if !isBdSQLUnsupportedInEmbeddedMode(err) {
		return 0, err
	}
	doltDir, ok, dirErr := s.embeddedDoltDir()
	if dirErr != nil {
		return 0, dirErr
	}
	if !ok {
		return 0, err
	}
	out, err = s.runner(doltDir, "dolt", "sql", "-r", "json", "-q", query+"; SELECT ROW_COUNT() AS rows_affected")
	if err != nil {
		return 0, fmt.Errorf("dolt sql: %w", err)
	}
	return parseDoltRowsAffected(out)
}

// stampGraphAwaitFields stamps the gate condition of every plan node that
// carries one, after `bd create --graph` committed the graph.
func (s *BdStore) stampGraphAwaitFields(plan *GraphApplyPlan, result *GraphApplyResult) error {
	for _, node := range plan.Nodes {
		f, any, err := newGateAwaitFields(node.AwaitType, node.AwaitID, node.Timeout)
		if err != nil {
			return fmt.Errorf("node %q: %w", node.Key, err)
		}
		if !any {
			continue
		}
		id := result.IDs[node.Key]
		if id == "" {
			return fmt.Errorf("node %q: no created id to stamp gate await on", node.Key)
		}
		if err := s.stampGateAwait(id, f); err != nil {
			return err
		}
	}
	return nil
}
