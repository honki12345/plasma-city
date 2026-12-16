package herdr

import "testing"

// TestPlacementFor covers how a runtime session name + reconciler env map to a
// herdr workspace and tab. The wisp cases are the reason this exists: their
// town-qualified, wisp-id runtime name must be lifted into the originating rig
// workspace under a themed tab.
func TestPlacementFor(t *testing.T) {
	tests := []struct {
		name     string
		sessName string
		env      map[string]string
		wantWS   string
		wantTab  string
	}{
		{
			name:     "wisp gets rig workspace and themed tab",
			sessName: "gastown__polecat-gc-wisp-3nvj3yx",
			env:      map[string]string{"PC_RIG": "webapp", "PC_ALIAS": "webapp/gastown.furiosa"},
			wantWS:   "webapp",
			wantTab:  "polecat-furiosa",
		},
		{
			name:     "wisp on mobile with bare alias",
			sessName: "gastown__polecat-gc-wisp-abc123",
			env:      map[string]string{"PC_RIG": "mobile", "PC_ALIAS": "nux"},
			wantWS:   "mobile",
			wantTab:  "polecat-nux",
		},
		{
			name:     "wisp falls back to PC_AGENT when no alias",
			sessName: "gastown__polecat-gc-wisp-abc123",
			env:      map[string]string{"PC_RIG": "webapp", "PC_AGENT": "webapp/gastown.slit"},
			wantWS:   "webapp",
			wantTab:  "polecat-slit",
		},
		{
			name:     "wisp with no alias yet keeps wisp tab but still moves to rig",
			sessName: "gastown__polecat-gc-wisp-abc123",
			env:      map[string]string{"PC_RIG": "webapp"},
			wantWS:   "webapp",
			wantTab:  "polecat-gc-wisp-abc123",
		},
		{
			name:     "alias that is itself the wisp identity is ignored",
			sessName: "gastown__polecat-gc-wisp-abc123",
			env:      map[string]string{"PC_RIG": "webapp", "PC_AGENT": "gastown.polecat-gc-wisp-abc123"},
			wantWS:   "webapp",
			wantTab:  "polecat-gc-wisp-abc123",
		},
		{
			// The wisp id is a bead id minted by the pouring scope, so it carries
			// that scope's beads prefix — "gc-" only when the city's HQ prefix is
			// literally "pc". Detection must be prefix-agnostic or every other
			// city keeps raw wisp ids in its tabs.
			name:     "wisp with non-pc city prefix gets themed tab",
			sessName: "gastown__polecat-az-wisp-z0pu0",
			env:      map[string]string{"PC_RIG": "plasmacity", "PC_ALIAS": "plasmacity/gastown.furiosa"},
			wantWS:   "plasmacity",
			wantTab:  "polecat-furiosa",
		},
		{
			name:     "wisp id with no role prefix is replaced whole",
			sessName: "gastown__az-wisp-z0pu0",
			env:      map[string]string{"PC_RIG": "plasmacity", "PC_ALIAS": "plasmacity/gastown.furiosa"},
			wantWS:   "plasmacity",
			wantTab:  "furiosa",
		},
		{
			// The deferred pool spawn blanks PC_ALIAS and leaves the session name
			// in PC_AGENT (build_desired_state_pool_info.go); once the alias
			// resolves the reconciler repopulates it.
			name:     "non-pc wisp falls back to PC_AGENT when alias not yet resolved",
			sessName: "gastown__polecat-az-wisp-g8ha3",
			env:      map[string]string{"PC_RIG": "plasmacity", "PC_ALIAS": "", "PC_AGENT": "plasmacity/gastown.nux"},
			wantWS:   "plasmacity",
			wantTab:  "polecat-nux",
		},
		{
			// Guard case: the deferred fallback hands back the session name
			// itself, which still carries the wisp id. Substituting it would
			// produce "polecat-gastown__polecat-az-wisp-z0pu0".
			name:     "non-pc alias that is itself the wisp identity is ignored",
			sessName: "gastown__polecat-az-wisp-z0pu0",
			env:      map[string]string{"PC_RIG": "plasmacity", "PC_ALIAS": "", "PC_AGENT": "gastown__polecat-az-wisp-z0pu0"},
			wantWS:   "plasmacity",
			wantTab:  "polecat-az-wisp-z0pu0",
		},
		{
			name:     "persistent rig agent unchanged",
			sessName: "webapp--gastown__witness",
			env:      map[string]string{"PC_RIG": "webapp", "PC_ALIAS": "webapp/gastown.witness"},
			wantWS:   "webapp",
			wantTab:  "witness",
		},
		{
			name:     "town-level agent has no rig and stays in town",
			sessName: "gastown__mayor",
			env:      map[string]string{"PC_ALIAS": "gastown.mayor"},
			wantWS:   "gastown",
			wantTab:  "mayor",
		},
		{
			name:     "no env falls back to structural name parsing",
			sessName: "webapp--gastown__refinery",
			env:      nil,
			wantWS:   "webapp",
			wantTab:  "refinery",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotWS, gotTab := placementFor(tt.sessName, tt.env)
			if gotWS != tt.wantWS || gotTab != tt.wantTab {
				t.Errorf("placementFor(%q, %v) = (%q, %q), want (%q, %q)",
					tt.sessName, tt.env, gotWS, gotTab, tt.wantWS, tt.wantTab)
			}
		})
	}
}
