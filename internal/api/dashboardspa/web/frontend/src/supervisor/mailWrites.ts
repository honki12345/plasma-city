import type { Message } from 'gas-city-dashboard-shared/pc-supervisor';
import { activeCityOrThrow } from '../api/cityBase';
import { supervisorApi } from './client';

export interface MailComposeDraft {
  to: string;
  subject: string;
  body: string;
  /**
   * Request the recipient's turn after sending (a managed wake when it is not
   * running) — `pc mail send --notify`. The dashboard's new mail always sets
   * it: a person writing to an agent from here expects it handled now, not on
   * the agent's next unrelated wake-up.
   */
  notify?: boolean;
}

export interface MailReplyDraft {
  body: string;
  /**
   * Request the recipient's turn after the reply (a managed wake when it is not
   * running) — `pc mail reply --notify`. The dashboard reply always sets it.
   */
  notify?: boolean;
}

export interface MailActionTarget {
  id: string;
  rig?: string;
}

export async function sendSupervisorMail(
  draft: MailComposeDraft,
  operatorWireAlias: string,
): Promise<Message> {
  return supervisorApi().sendMail(activeCityOrThrow('send supervisor mail'), {
    ...draft,
    from: operatorWireAlias,
  });
}

export async function markSupervisorMailRead(message: MailActionTarget): Promise<void> {
  await supervisorApi().markMailRead(
    activeCityOrThrow('mark supervisor mail read'),
    message.id,
    mailActionQuery(message),
  );
}

export async function markSupervisorMailUnread(message: MailActionTarget): Promise<void> {
  await supervisorApi().markMailUnread(
    activeCityOrThrow('mark supervisor mail unread'),
    message.id,
    mailActionQuery(message),
  );
}

export async function archiveSupervisorMail(message: MailActionTarget): Promise<void> {
  await supervisorApi().archiveMail(
    activeCityOrThrow('archive supervisor mail'),
    message.id,
    mailActionQuery(message),
  );
}

export async function replySupervisorMail(
  message: MailActionTarget,
  draft: MailReplyDraft,
  operatorWireAlias: string,
): Promise<void> {
  await supervisorApi().replyMail(
    activeCityOrThrow('reply supervisor mail'),
    message.id,
    {
      ...draft,
      from: operatorWireAlias,
    },
    mailActionQuery(message),
  );
}

function mailActionQuery(message: MailActionTarget): { rig: string } | undefined {
  return message.rig === undefined || message.rig.length === 0 ? undefined : { rig: message.rig };
}
