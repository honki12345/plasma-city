import { activeCityOrThrow } from '../api/cityBase';
import { supervisorApi } from './client';
import type {
  Bead,
  BeadCreateInputBody,
  SlingInputBody,
  SlingResponse,
} from 'gas-city-dashboard-shared/pc-supervisor';

export interface CreateAndSlingSupervisorBeadInput {
  title: string;
  description: string;
  rig: string;
  target: string;
}

export interface CreateAndSlingSupervisorBeadResult {
  bead: Bead;
  sling: SlingResponse;
}

export async function closeSupervisorBead(id: string): Promise<void> {
  await supervisorApi().closeBead(activeCityOrThrow('close supervisor bead'), id);
}

export async function createAndSlingSupervisorBead(
  input: CreateAndSlingSupervisorBeadInput,
): Promise<CreateAndSlingSupervisorBeadResult> {
  const title = input.title.trim();
  const description = input.description.trim();
  const rig = input.rig.trim();
  const target = input.target.trim();

  if (title.length === 0) throw new Error('bead title is required');
  if (target.length === 0) throw new Error('sling target is required');

  const cityName = activeCityOrThrow('create and sling supervisor bead');
  const createBody: BeadCreateInputBody = { title };
  if (description.length > 0) createBody.description = description;

  const bead = await supervisorApi().createBead(cityName, createBody);
  const slingBody: SlingInputBody = { bead: bead.id, target };
  if (rig.length > 0) slingBody.rig = rig;
  const sling = await supervisorApi().sling(cityName, slingBody);

  return { bead, sling };
}

export type GateDecision = 'approve' | 'request_changes';

export interface ReviewGateInput {
  decision: GateDecision;
  reason?: string;
  fixBead?: string;
  author?: string;
}

/** Approve or send back a human gate (POST /bead/{id}/review). */
export async function reviewSupervisorGate(gateId: string, input: ReviewGateInput) {
  const body: { decision: GateDecision; reason?: string; fix_bead?: string; author?: string } = {
    decision: input.decision,
  };
  if (input.reason !== undefined && input.reason.trim().length > 0)
    body.reason = input.reason.trim();
  if (input.fixBead !== undefined && input.fixBead.length > 0) body.fix_bead = input.fixBead;
  if (input.author !== undefined && input.author.length > 0) body.author = input.author;
  return supervisorApi().reviewBead(activeCityOrThrow('review supervisor gate'), gateId, body);
}
