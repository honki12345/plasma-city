package main

import (
	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/featureflags"
)

// applyFeatureFlags propagates daemon-level feature flags to the formula and
// molecule packages. Must be called after config.LoadWithIncludes and before
// any formula compilation or molecule instantiation.
func applyFeatureFlags(cfg *config.City) {
	featureflags.Apply(featureflags.FromConfig(cfg))
}
