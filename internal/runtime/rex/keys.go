package rex

import "strings"

// keyPayload is the payload of a Rex block.event "key" event. Every field is
// sent explicitly; Rex rejects a key event whose payload has the wrong shape.
type keyPayload struct {
	Key                string `json:"key"`
	Mods               string `json:"mods"`
	ConsumedMods       string `json:"consumed_mods"`
	Text               string `json:"text"`
	UnshiftedCodepoint int    `json:"unshifted_codepoint"`
	Composing          bool   `json:"composing"`
	Action             string `json:"action"`
}

// namedKeys maps tmux key names (the vocabulary SendKeys callers use) to Rex
// wire key names. Lookup is case-insensitive.
var namedKeys = map[string]string{
	"enter": "enter", "return": "enter", "escape": "escape", "esc": "escape",
	"tab": "tab", "bspace": "backspace", "backspace": "backspace",
	"up": "arrow_up", "down": "arrow_down", "left": "arrow_left", "right": "arrow_right",
	"home": "home", "end": "end", "dc": "delete", "delete": "delete",
	"ic": "insert", "insert": "insert", "ppage": "page_up", "pageup": "page_up",
	"npage": "page_down", "pagedown": "page_down",
	"f1": "f1", "f2": "f2", "f3": "f3", "f4": "f4", "f5": "f5", "f6": "f6",
	"f7": "f7", "f8": "f8", "f9": "f9", "f10": "f10", "f11": "f11", "f12": "f12",
}

// translatedKey is one SendKeys token after translation: either a key press
// (payload) or literal text to type (when the token is not a key name).
type translatedKey struct {
	payload *keyPayload
	text    string
}

// translateKey converts one tmux-style key token ("Enter", "C-c", "M-x",
// "BTab", "y", "Down") into a Rex key event. A token that is neither a key name
// nor a single character is typed as literal text, which is what tmux
// send-keys does with it.
func translateKey(token string) translatedKey {
	if token == "" {
		return translatedKey{}
	}
	var mods []string
	base := token
	for len(base) > 2 && base[1] == '-' && strings.ContainsRune("CMS", rune(base[0])) {
		switch base[0] {
		case 'C':
			mods = append(mods, "ctrl")
		case 'M':
			mods = append(mods, "alt")
		case 'S':
			mods = append(mods, "shift")
		}
		base = base[2:]
	}
	if strings.EqualFold(base, "btab") {
		mods = append(mods, "shift")
		base = "tab"
	}
	if strings.EqualFold(base, "space") {
		text := " "
		if contains(mods, "ctrl") || contains(mods, "alt") {
			text = ""
		}
		p := buildPayload("space", mods, 32, text)
		return translatedKey{payload: &p}
	}
	if wire, ok := namedKeys[strings.ToLower(base)]; ok {
		p := buildPayload(wire, mods, 0, "")
		return translatedKey{payload: &p}
	}
	if r := []rune(base); len(r) == 1 && isAlnum(r[0]) {
		ch := r[0]
		lower := ch
		if ch >= 'A' && ch <= 'Z' {
			lower = ch + ('a' - 'A')
			if !contains(mods, "shift") {
				mods = append(mods, "shift")
			}
		}
		wire := "key_" + string(lower)
		if ch >= '0' && ch <= '9' {
			wire = "digit_" + string(ch)
		}
		text := ""
		if !contains(mods, "ctrl") && !contains(mods, "alt") {
			text = string(ch)
		}
		p := buildPayload(wire, mods, int(lower), text)
		return translatedKey{payload: &p}
	}
	// Not a key name: type the original token as text, as tmux would.
	return translatedKey{text: token}
}

func buildPayload(key string, mods []string, codepoint int, text string) keyPayload {
	ordered := make([]string, 0, len(mods))
	for _, m := range []string{"shift", "ctrl", "alt"} {
		if contains(mods, m) {
			ordered = append(ordered, m)
		}
	}
	consumed := ""
	if text != "" && contains(mods, "shift") {
		consumed = "shift"
	}
	return keyPayload{
		Key:                key,
		Mods:               strings.Join(ordered, "+"),
		ConsumedMods:       consumed,
		Text:               text,
		UnshiftedCodepoint: codepoint,
		Action:             "press",
	}
}

func isAlnum(r rune) bool {
	return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')
}

func contains(ss []string, want string) bool {
	for _, s := range ss {
		if s == want {
			return true
		}
	}
	return false
}

// enterKey and ctrlCKey are the two key events the provider sends itself.
var (
	enterKey = buildPayload("enter", nil, 0, "")
	ctrlCKey = buildPayload("key_c", []string{"ctrl"}, 'c', "")
)
