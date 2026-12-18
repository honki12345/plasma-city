import { activeCityOrThrow } from '../api/cityBase';
import type { AgentModelItem } from 'gas-city-dashboard-shared/pc-supervisor';
import { supervisorApi } from './client';

export type SupervisorAgentModel = AgentModelItem;

/** Each agent's model for its next sessions, with the selectable models. */
export async function listAgentModels(): Promise<SupervisorAgentModel[]> {
  const body = await supervisorApi().agentModels(activeCityOrThrow('list agent models'));
  return (body.items ?? []).map((item) => ({ ...item, choices: item.choices ?? [] }));
}

/** Record the model an agent's next sessions launch with. */
export async function setAgentModel(name: string, model: string): Promise<void> {
  await supervisorApi().setAgentModel(activeCityOrThrow('set agent model'), { name, model });
}
