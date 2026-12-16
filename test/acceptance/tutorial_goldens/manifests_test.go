//go:build acceptance_c

package tutorialgoldens

import (
	"reflect"
	"testing"
)

type pageManifest struct {
	path     string
	commands []string
}

var tutorialPageManifests = []pageManifest{
	{
		path: "docs/tutorials/01-cities-and-rigs.md",
		commands: []string{
			"brew install plasmacity",
			"pc version",
			"pc init ~/my-city",
			"pc cities",
			"pc init ~/my-city --default-provider claude",
			"cd ~/my-city",
			"ls",
			"cat city.toml",
			"cat pack.toml",
			"pc status",
			"pc rig add ~/my-project",
			"cat city.toml",
			"pc rig list",
			"cd ~/my-project",
			`pc sling my-project/claude "Write hello world in python to the file hello.py"`,
			"pc bd show mp-ff9 --watch",
			"ls",
		},
	},
	{
		path: "docs/tutorials/02-agents.md",
		commands: []string{
			"pc agent add --name reviewer",
			"cat > agents/reviewer/agent.toml << 'EOF'",
			"pc prime",
			"cat > agents/reviewer/prompt.template.md << 'EOF'",
			"pc prime my-project/reviewer",
			"cd ~/my-project",
			`pc sling my-project/reviewer "Review hello.py and write review.md with feedback"`,
			"ls",
			"cat review.md",
		},
	},
	{
		path: "docs/tutorials/03-sessions.md",
		commands: []string{
			"cat pack.toml",
			"cat city.toml",
			"cat agents/reviewer/agent.toml",
			"pc session list --template my-project/reviewer",
			"pc session peek mc-8sfd",
			"pc session list",
			"pc session peek mayor --lines 3",
			"pc session attach mayor",
			`pc session nudge mayor "What's the current city status?"`,
			"pc session list",
			"pc session logs mayor --tail 2",
			"pc session logs mayor -f",
			`pc session nudge mayor "What's the current city status?"`,
		},
	},
	{
		path: "docs/tutorials/04-communication.md",
		commands: []string{
			`pc mail send mayor -s "Review needed" -m "Please look at the auth module changes in my-project"`,
			"pc mail check mayor",
			"pc mail inbox mayor",
			`pc session nudge mayor "Check mail and hook status, then act accordingly"`,
			"pc session peek mayor --lines 6",
		},
	},
	{
		path: "docs/tutorials/05-formulas.md",
		commands: []string{
			"cat > formulas/pancakes.toml << 'EOF'",
			"pc formula list",
			"pc formula show pancakes",
			"pc agent add --name worker",
			"cat > agents/worker/prompt.template.md << 'EOF'",
			"pc sling mayor pancakes --formula",
			"pc formula cook pancakes",
			"pc sling worker mc-79s",
			`pc formula cook greeting --var name="Alice"`,
			"pc formula cook greeting",
			`pc formula show greeting --var name="Alice"`,
			`pc formula cook feature-work --var title="Auth overhaul" --var branch="develop"`,
			`pc formula cook feature-work --var title="Auth overhaul" --var priority="critical"`,
			`pc formula show feature-work --var title="Auth system"`,
			"pc formula show deploy-flow --var env=dev",
			"pc formula show deploy-flow --var env=staging",
			"pc formula show retry-deploy",
			"pc formula show poll-until",
			"pc formula show checked",
		},
	},
	{
		path: "docs/tutorials/06-beads.md",
		commands: []string{
			"cat pack.toml",
			"cat city.toml",
			"cat agents/reviewer/agent.toml",
			"bd list",
			`bd create "Fix the login bug"`,
			`bd create "Refactor auth module" --type feature`,
			`bd create "Update API docs"`,
			"bd close mc-ykp",
			"bd list --status open --flat",
			"bd list --status in_progress --flat",
			"bd label add mc-a4l priority:high",
			"bd label add mc-a4l frontend",
			"bd list --label priority:high --flat",
			"bd update mc-a4l --set-metadata branch=feature/auth --set-metadata reviewer=sky",
			"bd dep mc-a4l --blocks mc-xp7",
			`pc convoy create "Sprint 42" mc-ykp mc-a4l mc-xp7`,
			"pc convoy status mc-d4g",
			`pc convoy create "Auth rewrite" --owned --target integration/auth`,
			"pc convoy land mc-0ud",
			"pc convoy add mc-d4g mc-xp7",
			"pc convoy check",
			"pc convoy stranded",
			`pc convoy create "Deploy v2" --owner mayor --merge mr --target main`,
			"pc convoy target mc-zk1 develop",
			"bd ready --metadata-field pc.routed_to=my-project/worker --unassigned --limit=1",
			"bd list --status open --type task --flat",
			"bd show mc-a4l",
			"bd close mc-a4l",
		},
	},
	{
		path: "docs/tutorials/07-orders.md",
		commands: []string{
			"pc order list",
			"pc order show pancakes-check",
			"pc order check",
			"pc order run pancakes-check",
			"pc order history",
			"pc order history pancakes-check",
			"pc order list",
			"pc order show test-suite --rig my-api",
			"pc order run test-suite --rig my-api",
			"pc start",
			"pc order list",
			"pc order check",
		},
	},
}

func TestTutorialCommandInventoryMatchesPinnedDocs(t *testing.T) {
	snapshot := loadTutorialSnapshot(t)
	for _, manifest := range tutorialPageManifests {
		t.Run(manifest.path, func(t *testing.T) {
			page, ok := snapshot.pages[manifest.path]
			if !ok {
				t.Fatalf("snapshot missing page %s", manifest.path)
			}
			got := make([]string, 0, len(page.Commands))
			for _, cmd := range page.Commands {
				got = append(got, cmd.Text)
			}
			if !reflect.DeepEqual(got, manifest.commands) {
				t.Fatalf("command inventory drift for %s\nwant: %#v\ngot:  %#v", manifest.path, manifest.commands, got)
			}
		})
	}
}
