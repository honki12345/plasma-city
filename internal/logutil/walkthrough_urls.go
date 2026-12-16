package logutil

// WalkthroughURL maps fatal failure-mode keys to their docs pages in the
// Plasma City repository (there is no separate hosted docs site).
var WalkthroughURL = map[string]string{
	"bd_op_init_timeout":   "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#bd-op-init-timeout",
	"pack_schema_mismatch": "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#pack-schema-mismatch",
	"duplicate_name_v1v2":  "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#duplicate-name",
	"duplicate_name_other": "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#duplicate-name",
	"unknown_field":        "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#unknown-field-agent-pool",
	"rig_path_required":    "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#rig-path-required",
	"template_not_found":   "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#template-not-found",
	"duplicate_identity":   "https://github.com/honki12345/plasma-city/blob/plasma-main/docs/troubleshooting/pc-start-walkthrough.mdx#duplicate-identity",
}
