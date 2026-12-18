package api

import (
	"log"
	"strings"
)

// MailNotifier is optionally implemented by a State that can request a mail
// recipient's turn — the API twin of `pc mail reply --notify` and
// `pc mail send --notify`: a live nudge when the recipient session is running,
// otherwise a queued nudge plus a managed wake. The controller's state
// implements it with the CLI's own notify path; a State without it (tests, a
// read-only projection) simply does not notify.
type MailNotifier interface {
	NotifyMailRecipient(recipient, sender, messageID string) error
}

// notifyMailRecipientAsync requests the recipient's turn after a mail write
// that asked for it. Like the CLI it never notifies "human" (there is no
// session to wake), and a failure never fails the write: the mail is already
// stored and the recipient reads it on its next turn anyway. It runs in the
// background because a running recipient's nudge waits for an idle boundary.
func (s *Server) notifyMailRecipientAsync(recipient, sender, messageID string) {
	recipient = strings.TrimSpace(recipient)
	if recipient == "" || recipient == "human" {
		return
	}
	notifier, ok := s.state.(MailNotifier)
	if !ok {
		log.Printf("pc api: mail %s: notify requested but this city cannot request a turn for %q", messageID, recipient)
		return
	}
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("pc api: mail %s: notify %q panicked: %v", messageID, recipient, r)
			}
		}()
		if err := notifier.NotifyMailRecipient(recipient, sender, messageID); err != nil {
			log.Printf("pc api: mail %s: notify %q failed: %v", messageID, recipient, err)
		}
	}()
}
