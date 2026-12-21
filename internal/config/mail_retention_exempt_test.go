package config

import (
	"reflect"
	"testing"
)

// plasma-city: [mail] retention_exempt_recipients — unset means ["human"],
// an explicit empty list means nobody is exempt.
func TestMailConfigRetentionExemptRecipientList(t *testing.T) {
	cases := []struct {
		name string
		toml string
		want []string
	}{
		{"unset", "[workspace]\nname = \"t\"\n", []string{"human"}},
		{"explicit empty", "[workspace]\nname = \"t\"\n\n[mail]\nretention_exempt_recipients = []\n", []string{}},
		{"custom", "[workspace]\nname = \"t\"\n\n[mail]\nretention_exempt_recipients = [\"human\", \" mayor \", \"\"]\n", []string{"human", "mayor"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg, err := Parse([]byte(tc.toml))
			if err != nil {
				t.Fatalf("Parse: %v", err)
			}
			if got := cfg.Mail.RetentionExemptRecipientList(); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("RetentionExemptRecipientList() = %#v, want %#v", got, tc.want)
			}
		})
	}
}

func TestMailConfigRetentionExemptDefaultIsNotAliased(t *testing.T) {
	got := MailConfig{}.RetentionExemptRecipientList()
	got[0] = "changed"
	if DefaultMailRetentionExemptRecipients[0] != "human" {
		t.Fatal("caller mutation leaked into DefaultMailRetentionExemptRecipients")
	}
}
