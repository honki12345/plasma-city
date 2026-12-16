// Package dolt embeds the dolt database management pack for bundling into the pc binary.
package dolt

import "embed"

// PackFS contains the dolt pack files: pack.toml, doctor/, commands/,
// formulas/, orders/, agents/, and assets/.
//
//go:embed pack.toml doctor commands formulas orders agents all:assets
var PackFS embed.FS
