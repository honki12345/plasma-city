package main

import (
	"errors"

	"github.com/honki12345/plasma-city/internal/api"
)

// NotifyMailRecipient implements api.MailNotifier: the dashboard's mail
// reply/send with notify=true requests a recipient turn exactly like
// `pc mail reply --notify` / `pc mail send --notify` — a live wait-idle nudge
// when the recipient session is running, otherwise a queued nudge plus a
// managed wake. It reuses the CLI path (resolveNudgeTarget →
// sendMailNotifyWithWorker) over this city's own config, nudges store, and
// session provider, so the API server never walks up from its working
// directory to find a city.
func (cs *controllerState) NotifyMailRecipient(recipient, sender, messageID string) error {
	cfg := cs.Config()
	sp := cs.SessionProvider()
	store := cs.NudgesBeadStore().Store
	if store == nil {
		return errors.New("no nudges store for this city")
	}
	if sp == nil {
		return errors.New("no session provider for this city")
	}
	target, err := resolveNudgeTargetInStore(cs.CityPath(), cfg, store, recipient)
	if err != nil {
		return err
	}
	return sendMailNotifyWithWorker(target, store, sp, sender, messageID)
}

var _ api.MailNotifier = (*controllerState)(nil)
