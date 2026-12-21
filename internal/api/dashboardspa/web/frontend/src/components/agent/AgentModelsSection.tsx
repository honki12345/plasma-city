import { useMemo, useState } from 'react';
import type { AgentModelChoice, SessionResponse } from 'gas-city-dashboard-shared/pc-supervisor';
import { READ_ONLY_CONTROL_TITLE, useReadOnly } from '../../contexts/ReadOnlyContext';
import { useCachedData } from '../../hooks/useCachedData';
import { AGENT_MODELS, agentRoleLabel } from '../../lib/ko/agents';
import {
  listAgentModels,
  setAgentModel,
  type SupervisorAgentModel,
} from '../../supervisor/agentModels';

// 담당 화면 위 「담당별 모델」 표(ca-v2a93 · 훈기님 안 A). 담당마다 모델을 고르면
// 도시 설정(city.toml [[patches.agent]] option_defaults.model)에 바로 저장되고,
// 새로 뜨는 세션부터 그 모델로 일한다. 일하는 세션은 하던 카드를 끝낼 때까지 그대로
// 둔다(컨트롤러의 설정 바뀜 처리가 일 없는 세션만 내린다).
// 추론 정도(ca-o5vdv0 · 훈기님 안 B): 추론을 하는 모델은 같은 칸에서 「GPT 6.3 Astra · 보통」처럼
// 모델과 추론 정도를 함께 고른다. 값은 pi가 읽는 「모델:단계」(gpt-6.3-astra:medium)로 저장되고,
// 목록은 모델마다 묶음(optgroup)으로 나눈다.

const ROLE_ORDER = ['접수', '조사', '기획', '구현', '검증', '리뷰', '병합', 'mayor', '감독'];

/** 「Claude Opus 5.5 (하네스)」 → 「Opus 5.5」. 표 칸에 맞게 줄인 모델 이름. */
export function shortModelLabel(label: string): string {
  return label
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/^Claude\s+/i, '')
    .trim();
}

type ModelChoice = AgentModelChoice;

/** 「GPT 6.3 Astra · 보통」. 추론을 하는 모델은 단계 이름(없으면 「기본」)을 붙인다. */
export function choiceLabel(choice: ModelChoice): string {
  const name = shortModelLabel(choice.label);
  if (choice.thinking) {
    return `${name} · ${AGENT_MODELS.thinking[choice.thinking] ?? choice.thinking}`;
  }
  return choice.reasoning ? `${name} · ${AGENT_MODELS.thinkingDefault}` : name;
}

function modelLabel(item: SupervisorAgentModel, value: string | undefined): string {
  if (!value) return '';
  const choice = (item.choices ?? []).find((c) => c.value === value);
  return choice ? choiceLabel(choice) : shortModelLabel(value);
}

interface ChoiceGroup {
  /** 추론 단계 묶음이면 모델 이름, 아니면 undefined(묶지 않는 한 줄). */
  label?: string;
  choices: ModelChoice[];
}

/** 같은 모델의 추론 단계들을 한 묶음으로. 순서는 받은 그대로. */
export function groupChoices(choices: readonly ModelChoice[]): ChoiceGroup[] {
  const groups: ChoiceGroup[] = [];
  const byModel = new Map<string, ChoiceGroup>();
  for (const choice of choices) {
    if (!choice.reasoning || !choice.model) {
      groups.push({ choices: [choice] });
      continue;
    }
    let group = byModel.get(choice.model);
    if (group === undefined) {
      group = { label: shortModelLabel(choice.label), choices: [] };
      byModel.set(choice.model, group);
      groups.push(group);
    }
    group.choices.push(choice);
  }
  return groups;
}

function roleOrder(item: SupervisorAgentModel): number {
  const role = agentRoleLabel(item.name);
  const idx = role === undefined ? -1 : ROLE_ORDER.indexOf(role);
  return idx === -1 ? ROLE_ORDER.length : idx;
}

/** 지금 살아 있는 그 담당 세션 수(새 모델로 바뀌기 전까지 하던 일을 끝낼 세션). */
function runningSessions(sessions: readonly SessionResponse[], agent: string): number {
  return sessions.filter((s) => s.template === agent && s.running).length;
}

interface Notice {
  name: string;
  text: string;
  tone: 'status' | 'alert';
}

export function AgentModelsSection({ sessions }: { sessions: readonly SessionResponse[] }) {
  const readOnly = useReadOnly();
  const { data, loading, error, refresh } = useCachedData('agent-models', () => listAgentModels());
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());

  const rows = useMemo(
    () =>
      [...(data ?? [])].sort((a, b) => roleOrder(a) - roleOrder(b) || a.name.localeCompare(b.name)),
    [data],
  );

  async function choose(item: SupervisorAgentModel, model: string) {
    if (model === item.model) return;
    const role = agentRoleLabel(item.name) ?? item.name;
    const from = modelLabel(item, item.model) || item.model || '';
    const to = modelLabel(item, model) || model;
    setSaving(item.name);
    setNotice(null);
    try {
      await setAgentModel(item.name, model);
      setChanged((prev) => new Set(prev).add(item.name));
      setNotice({
        name: item.name,
        tone: 'status',
        text: AGENT_MODELS.saved(role, from, to, runningSessions(sessions, item.name)),
      });
      await refresh();
    } catch (err) {
      setNotice({
        name: item.name,
        tone: 'alert',
        text: AGENT_MODELS.saveFailed(role, err instanceof Error ? err.message : String(err)),
      });
    } finally {
      setSaving(null);
    }
  }

  return (
    <section aria-label={AGENT_MODELS.aria} className="mb-10">
      <header className="flex items-baseline justify-between border-b border-rule pb-2 mb-2">
        <h2 className="text-headline text-fg">{AGENT_MODELS.heading}</h2>
      </header>
      <p className="mb-3 text-body text-fg-muted leading-snug">{AGENT_MODELS.caption}</p>
      {error !== null && data === undefined ? (
        <p className="text-body text-accent" role="alert">
          {AGENT_MODELS.unavailable}
        </p>
      ) : loading && data === undefined ? (
        <p className="text-body text-fg-muted">{AGENT_MODELS.loading}</p>
      ) : rows.length === 0 ? (
        <p className="text-body text-fg-muted">{AGENT_MODELS.none}</p>
      ) : (
        <ul className="divide-y divide-rule">
          {rows.map((item) => {
            const role = agentRoleLabel(item.name);
            const isChanged = changed.has(item.name);
            return (
              <li
                key={item.name}
                className="flex items-center justify-between gap-4 py-2"
                data-agent-model={item.name}
              >
                <div className="min-w-0 truncate text-body">
                  {role !== undefined && role !== item.name && (
                    <span className="mr-2 text-fg">{role}</span>
                  )}
                  <span className="text-fg-muted">{item.name}</span>
                  {isChanged && (
                    <span className="ml-2 text-label uppercase tracking-wider text-warn">
                      {AGENT_MODELS.changedTag}
                    </span>
                  )}
                </div>
                <select
                  aria-label={AGENT_MODELS.selectAria(role ?? item.name)}
                  value={item.model ?? ''}
                  disabled={readOnly || saving !== null}
                  title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
                  onChange={(e) => void choose(item, e.target.value)}
                  className="min-w-[10rem] rounded border border-rule bg-transparent px-2 py-1 text-body text-fg focus-mark cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {(item.model ?? '') === '' && <option value="">·</option>}
                  {groupChoices(item.choices ?? []).map((group) => {
                    const options = group.choices.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choiceLabel(choice)}
                      </option>
                    ));
                    return group.label === undefined ? (
                      options[0]
                    ) : (
                      <optgroup key={`group:${group.choices[0]?.model}`} label={group.label}>
                        {options}
                      </optgroup>
                    );
                  })}
                </select>
              </li>
            );
          })}
        </ul>
      )}
      {saving !== null && (
        <p className="mt-3 text-body text-fg-muted" role="status">
          {AGENT_MODELS.saving}
        </p>
      )}
      {notice !== null && saving === null && (
        <p
          className={`mt-3 text-body ${notice.tone === 'alert' ? 'text-accent' : 'text-fg'}`}
          role={notice.tone}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}
