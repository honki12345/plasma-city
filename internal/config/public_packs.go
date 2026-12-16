package config

const (
	// BundledPackImportVersion pins the [imports.core]/[imports.bd] entries
	// pc init writes for the plasmacity.git packs bundled with the binary.
	// This is the CANONICAL pin: the only commit the binary pre-seeds into
	// the repo cache from its embedded content (in a binary-content-hashed
	// cache slot, so different binaries never fight over one entry). A
	// bundled source pinned at any other commit is an ordinary remote
	// import and is fetched from git for real — so editing a pin always
	// does what it says. The pin names a real plasmacity.git commit whose
	// bundled pack trees match the content this binary embeds, so a pc that
	// does not know the pin (an older release reading a newer city) fetches
	// the same bytes. scripts/check-embedded-pins (RC Gate) checks that the
	// commit is an ancestor of the release ref with identical core/bd/dolt
	// trees; bump the pin (and append the old value to
	// SupersededBundledPackImportVersions) when cutting a release whose
	// bundled core/bd/dolt content changed.
	BundledPackImportVersion = "sha:5618ef7125124542c1765d6cfe50dfcd975b126a"
)

// SupersededBundledPackImportVersions lists previous canonical pins for the
// plasmacity.git core/bd/dolt bundled packs, oldest first. Older pc releases
// wrote these as the canonical pin for content they only ever meant as "the
// builtin", so the running binary keeps serving its embedded content for
// them (never a git fetch of the old commit), and the packv2-import-state
// doctor fix rewrites them to the current BundledPackImportVersion.
// Deliberate user pins at other commits are untouched. When bumping
// BundledPackImportVersion, append the old value here.
var SupersededBundledPackImportVersions = []string{
	// Older Pack v2 lockfiles stored the bundled-pack content hash as the
	// canonical pin for plasmacity.git bundled packs. That value is not a git
	// commit, so current binaries must re-pin it offline instead of trying to
	// fetch it as an exact commit.
	"sha:282d2bf26b1a9396016e90b0128c1cd16b719f4d3af7cd0ea06cf25fbc426d18",
	// The June 2026 marker commit every pc through v1.5.0 wrote. Its tree
	// predates the content those binaries embedded, so it is served from
	// embedded content and never fetched (isSupersededEmbeddedOnlyPin).
	"sha:f895c0ff47d6ee9334ed282a416387eb5b084d24",
	// The hotfix/1.5.1 pin before #7498 changed the bundled core reaper.
	"sha:3dcfe0969e26aac651c5c65c0a5d73f2d8cc16c5",
	// The hotfix/1.5.1 pin before the LEGO backports (#8219, #8224, #8230,
	// #8218, #8215, #8232) changed the bundled core, bd and dolt packs.
	"sha:505dcdcbce087c7b29c6a6eeb4ca37fe646b5e42",
	// The hotfix/1.5.1 pin before #9902 (v1.5.2) changed the bundled dolt
	// server script examples/bd/assets/scripts/pc-beads-bd.sh.
	"sha:2e643dc2eb5ff84d9853ecaa6961a87a8e4043ae",
}
