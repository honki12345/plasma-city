package configedit

import (
	"errors"
	"fmt"

	"github.com/honki12345/plasma-city/internal/config"
)

// SetAgentModel records the model an agent's next sessions launch with, as
// option_defaults.model on the agent's [[patches.agent]] block in city.toml
// (model "" removes the override so the provider default applies again).
//
// The edit is byte-preserving (comments and key order in city.toml survive)
// and never falls back to the lossy full rewrite: when the on-disk block
// cannot be edited unambiguously the call fails with an error wrapping
// [ErrValidation] and city.toml is left untouched.
//
// Running sessions are not touched here. The controller's config-drift
// handling picks the change up: an idle pool session is drained and the next
// one starts with the new model, while a session with assigned work keeps
// running until that work is done.
func (e *Editor) SetAgentModel(name, model string) error {
	if err := config.ValidateModelValue(model); err != nil {
		return fmt.Errorf("%w: %w", ErrValidation, err)
	}
	return e.EditExpanded(func(raw, expanded *config.City) error {
		var agent *config.Agent
		for i := range expanded.Agents {
			if config.AgentMatchesIdentity(&expanded.Agents[i], name) {
				agent = &expanded.Agents[i]
				break
			}
		}
		if agent == nil {
			return fmt.Errorf("%w: agent %q", ErrNotFound, name)
		}
		dir, base := config.ParseQualifiedName(agent.QualifiedName())
		if err := config.SetAgentPatchModelForEdit(e.fs, e.tomlPath, raw, dir, base, model); err != nil {
			if errors.Is(err, config.ErrSurgicalAgentEditUnsupported) {
				return fmt.Errorf("%w: %w", ErrValidation, err)
			}
			return err
		}
		return ErrUnmodified
	})
}
