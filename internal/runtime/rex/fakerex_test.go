package rex

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// fakeRex is an in-memory Rex server for tests. It implements apiCaller by
// decoding the same JSON params the CLI would send and answering with the same
// reply shapes (taken from `rex api describe` on API revision 31), including
// the not_found / server-unavailable error classes.
//
// Blocks do not run real programs. A block's "program" is simulated: typed
// text and pastes are appended to its screen, Enter on a line "exit N" ends
// the program with that code, and tests can set program status records
// directly to stand in for OSC 7501 reports.
type fakeRex struct {
	mu       sync.Mutex
	down     bool
	sessions map[string]*fakeSession
	order    []string
	nextID   int64
	nextPID  int64
	calls    []string
	// keepScreen disables the auto-exit of a "exit N" line (for tests that
	// type that text on purpose).
	failMethod map[string]error
	// onFormat, when set, runs (under mu) before each screen read with the
	// running count of reads, so a test can change the screen mid-sequence.
	onFormat func(b *fakeBlock, n int)
	formats  int
	// onInput, when set, runs (under mu) after each key or paste event
	// reaches a running block, so a test can model the program reacting
	// (a menu closing on its number key, a question taking its answer).
	onInput func(b *fakeBlock, event string)
}

type fakeSession struct {
	id     string
	label  string
	blocks map[string]*fakeBlock
	order  []string
}

type fakeBlock struct {
	id       string
	windowID string
	label    string
	opts     map[string]any
	pid      int
	fgPID    int
	fgName   string
	exit     *exitInfo
	screen   []string
	input    string // the current line being typed
	status   []statusRecord
	owner    *string
	events   []string // "paste:<text>", "key:<key>/<mods>", "write:<text>"
	cleared  int
	// vtScreen, when set, answers format=vt (styled screen) reads.
	vtScreen func() []string
}

func newFakeRex() *fakeRex {
	return &fakeRex{sessions: map[string]*fakeSession{}, nextPID: 40000, failMethod: map[string]error{}}
}

func (f *fakeRex) newID(kind string) string {
	n := atomic.AddInt64(&f.nextID, 1)
	return fmt.Sprintf("%s:00000000-0000-7000-8000-%012x", kind, n)
}

func (f *fakeRex) setDown(down bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.down = down
}

func (f *fakeRex) callLog() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.calls...)
}

// addForeignSession adds a session the provider did not create (the human's).
func (f *fakeRex) addForeignSession(label string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	id := f.newID("session")
	f.sessions[id] = &fakeSession{id: id, label: label, blocks: map[string]*fakeBlock{}}
	f.order = append(f.order, id)
	b := &fakeBlock{id: f.newID("block"), windowID: f.newID("window"), label: "mine", pid: int(atomic.AddInt64(&f.nextPID, 1))}
	b.fgPID, b.fgName = b.pid, "zsh"
	f.sessions[id].blocks[b.id] = b
	f.sessions[id].order = append(f.sessions[id].order, b.id)
	return id
}

func (f *fakeRex) block(sessionID, blockID string) *fakeBlock {
	f.mu.Lock()
	defer f.mu.Unlock()
	if s := f.sessions[sessionID]; s != nil {
		return s.blocks[blockID]
	}
	return nil
}

// withBlock runs fn on a block under the lock.
func (f *fakeRex) withBlock(sessionID, blockID string, fn func(b *fakeBlock)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if s := f.sessions[sessionID]; s != nil {
		if b := s.blocks[blockID]; b != nil {
			fn(b)
		}
	}
}

func (f *fakeRex) sessionCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.sessions)
}

func notFound(what string) error { return fmt.Errorf("fake rex: %s: %w", what, errNotFound) }

func (f *fakeRex) killSession(_ context.Context, sessionID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, "kill "+sessionID)
	if f.down {
		return ErrServerUnavailable
	}
	if _, ok := f.sessions[sessionID]; !ok {
		return notFound("session")
	}
	delete(f.sessions, sessionID)
	for i, id := range f.order {
		if id == sessionID {
			f.order = append(f.order[:i], f.order[i+1:]...)
			break
		}
	}
	return nil
}

func (f *fakeRex) call(_ context.Context, method string, params any, out any) error {
	raw, err := json.Marshal(params)
	if err != nil {
		return err
	}
	var in map[string]any
	if err := json.Unmarshal(raw, &in); err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	label := method
	if m, ok := in["method"].(string); ok {
		label += "/" + m
	}
	f.calls = append(f.calls, label)
	if f.down {
		return ErrServerUnavailable
	}
	if err := f.failMethod[label]; err != nil {
		return err
	}
	reply, err := f.dispatch(method, in)
	if err != nil {
		return err
	}
	if out == nil {
		return nil
	}
	b, err := json.Marshal(reply)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, out)
}

func str(in map[string]any, k string) string { s, _ := in[k].(string); return s }

func (f *fakeRex) lookup(in map[string]any) (*fakeSession, *fakeBlock, error) {
	s := f.sessions[str(in, "session_id")]
	if s == nil {
		return nil, nil, notFound("session")
	}
	b := s.blocks[str(in, "block_id")]
	if b == nil {
		return s, nil, notFound("block")
	}
	return s, b, nil
}

func (f *fakeRex) newBlock(s *fakeSession, windowID string, layout map[string]any) *fakeBlock {
	blk, _ := layout["block"].(map[string]any)
	opts, _ := blk["options"].(map[string]any)
	b := &fakeBlock{
		id:       f.newID("block"),
		windowID: windowID,
		label:    str(blk, "label"),
		opts:     opts,
		pid:      int(atomic.AddInt64(&f.nextPID, 1)),
	}
	b.fgPID, b.fgName = b.pid, "sh"
	b.screen = []string{"$"}
	// Stand in for the launch script's first instruction (rm -f -- itself),
	// which a real block runs as soon as its program starts.
	if cmd, ok := opts["command"].([]any); ok && len(cmd) == 2 {
		if path, ok := cmd[1].(string); ok && strings.Contains(path, launchFilePrefix) {
			_ = os.Remove(path)
		}
	}
	s.blocks[b.id] = b
	s.order = append(s.order, b.id)
	return b
}

func (f *fakeRex) dispatch(method string, in map[string]any) (any, error) {
	switch method {
	case "session.list":
		var out []map[string]any
		for _, id := range f.order {
			out = append(out, map[string]any{"session_id": id, "label": f.sessions[id].label})
		}
		return map[string]any{"sessions": out}, nil
	case "session.create":
		id := f.newID("session")
		f.sessions[id] = &fakeSession{id: id, label: str(in, "label"), blocks: map[string]*fakeBlock{}}
		f.order = append(f.order, id)
		return map[string]any{"session_id": id}, nil
	case "session.list_blocks":
		s := f.sessions[str(in, "session_id")]
		if s == nil {
			return nil, notFound("session")
		}
		var out []map[string]any
		for _, id := range s.order {
			b := s.blocks[id]
			out = append(out, map[string]any{"block_id": b.id, "label": b.label, "placement": "placed", "window_id": b.windowID})
		}
		return map[string]any{"blocks": out}, nil
	case "session.new_window":
		s := f.sessions[str(in, "session_id")]
		if s == nil {
			return nil, notFound("session")
		}
		layout, _ := in["layout"].(map[string]any)
		w := f.newID("window")
		b := f.newBlock(s, w, layout)
		return map[string]any{"window_id": w, "block_ids": []string{b.id}, "revision": 1}, nil
	case "session.new_split":
		s := f.sessions[str(in, "session_id")]
		if s == nil {
			return nil, notFound("session")
		}
		anchor := s.blocks[str(in, "anchor_id")]
		if anchor == nil {
			return nil, notFound("block")
		}
		layout, _ := in["layout"].(map[string]any)
		b := f.newBlock(s, anchor.windowID, layout)
		return map[string]any{"anchor_id": anchor.id, "block_ids": []string{b.id}, "revision": 2}, nil
	case "session.focus_block":
		if _, _, err := f.lookup(in); err != nil {
			return nil, err
		}
		return map[string]any{"revision": 3}, nil
	case "block.close":
		s, b, err := f.lookup(in)
		if err != nil {
			return nil, err
		}
		delete(s.blocks, b.id)
		for i, id := range s.order {
			if id == b.id {
				s.order = append(s.order[:i], s.order[i+1:]...)
				break
			}
		}
		return map[string]any{"block_id": b.id, "revision": 4}, nil
	case "block.event":
		_, b, err := f.lookup(in)
		if err != nil {
			return nil, err
		}
		ev, _ := in["event"].(map[string]any)
		payload, _ := ev["payload"].(map[string]any)
		switch str(ev, "type") {
		case "paste":
			text := str(payload, "text")
			b.events = append(b.events, "paste:"+text)
			if b.exit == nil {
				b.input += text
				if f.onInput != nil {
					f.onInput(b, "paste:"+text)
				}
			}
		case "key":
			key, mods := str(payload, "key"), str(payload, "mods")
			b.events = append(b.events, "key:"+key+"/"+mods)
			if b.exit != nil {
				break
			}
			if f.onInput != nil {
				f.onInput(b, "key:"+key+"/"+mods)
				break
			}
			switch {
			case key == "enter" && mods == "":
				b.submit()
			case key == "key_c" && mods == "ctrl":
				b.screen = append(b.screen, b.input+"^C", "$")
				b.input = ""
			default:
				b.input += str(payload, "text")
			}
		default:
			return nil, fmt.Errorf("fake rex: bad event type")
		}
		return map[string]any{}, nil
	case "block.method":
		_, b, err := f.lookup(in)
		if err != nil {
			return nil, err
		}
		args, _ := in["args"].(map[string]any)
		return f.blockMethod(b, str(in, "method"), args)
	}
	return nil, fmt.Errorf("fake rex: unknown method %s", method)
}

// submit runs the typed line: "exit N" ends the program; anything else is
// echoed to the screen.
func (b *fakeBlock) submit() {
	line := b.input
	b.input = ""
	var code int
	if n, _ := fmt.Sscanf(strings.TrimSpace(line), "exit %d", &code); n == 1 {
		b.screen = append(b.screen, "$ "+line)
		b.exit = &exitInfo{ExitCode: code}
		b.status = nil // Rex drops working/blocked/idle records on exit
		return
	}
	b.screen = append(b.screen, "$ "+line, "$")
}

func (f *fakeRex) blockMethod(b *fakeBlock, method string, args map[string]any) (any, error) {
	switch method {
	case "process":
		if b.exit != nil {
			return map[string]any{"last_exit": b.exit}, nil
		}
		return map[string]any{
			"last_exit":  nil,
			"child":      map[string]any{"pid": b.pid, "user_id": 501, "name": "sh"},
			"foreground": map[string]any{"pid": b.fgPID, "user_id": 501, "name": b.fgName},
		}, nil
	case "program_status":
		recs := b.status
		if recs == nil {
			recs = []statusRecord{}
		}
		return map[string]any{"records": recs}, nil
	case "format":
		f.formats++
		if f.onFormat != nil {
			f.onFormat(b, f.formats)
		}
		if format, _ := args["format"].(string); format == "vt" && b.vtScreen != nil {
			return map[string]any{"content": strings.Join(b.vtScreen(), "\r\n")}, nil
		}
		content := strings.Join(b.screen, "\n")
		if b.input != "" {
			content += " " + b.input
		}
		return map[string]any{"content": content}, nil
	case "clear":
		b.cleared++
		b.screen = []string{"$"}
		return map[string]any{}, nil
	case "write":
		data, _ := args["data"].(string)
		b.events = append(b.events, "write:"+data)
		if b.exit == nil {
			b.input += data
		}
		return map[string]any{"bytes_written": len(data)}, nil
	case "size":
		return map[string]any{"columns": 80, "rows": 24, "cell_width_px": 8, "cell_height_px": 16, "owner": b.owner, "desired": []any{}}, nil
	case "modes":
		return map[string]any{"screen": "primary", "modes": []any{}}, nil
	}
	return nil, fmt.Errorf("fake rex: unknown block method %s", method)
}

// setBlocked stands in for the foreground program emitting
// OSC 7501 state=blocked:kind=<kind>:msg=<msg> (Rex serves msg decoded).
func (f *fakeRex) setBlocked(sessionID, blockID, kind, msg string) {
	f.withBlock(sessionID, blockID, func(b *fakeBlock) {
		b.status = []statusRecord{{
			State:     "blocked",
			Kind:      kind,
			Msg:       msg,
			App:       "claude-code",
			UpdatedAt: time.Now().UTC().Format(time.RFC3339Nano),
			Owner:     &statusOwner{PID: b.fgPID, Name: b.fgName},
		}}
	})
}

// setScreen replaces the block's screen and clears its input line.
func (f *fakeRex) setScreen(sessionID, blockID, text string) {
	f.withBlock(sessionID, blockID, func(b *fakeBlock) {
		b.screen = strings.Split(text, "\n")
		b.input = ""
	})
}

// blockEvents returns the input events sent to a block so far.
func (f *fakeRex) blockEvents(sessionID, blockID string) []string {
	var out []string
	f.withBlock(sessionID, blockID, func(b *fakeBlock) { out = append(out, b.events...) })
	return out
}

// setStatus stands in for the block's foreground program emitting
// OSC 7501 state=<state>.
func (f *fakeRex) setStatus(sessionID, blockID, state string) {
	f.withBlock(sessionID, blockID, func(b *fakeBlock) {
		b.status = []statusRecord{{
			State:     state,
			UpdatedAt: time.Now().UTC().Format(time.RFC3339Nano),
			Owner:     &statusOwner{PID: b.fgPID, Name: b.fgName},
		}}
	})
}
