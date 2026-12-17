import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  ActivityTrace,
  Gauge,
  Odometer,
  PipelineBar,
  RunRings,
  StatTile,
  StatusLamps,
} from './Instruments';
import { COCKPIT } from '../../lib/ko/home';

describe('cockpit instruments', () => {
  afterEach(() => cleanup());

  it('exposes the odometer reading in the accessibility tree', () => {
    render(<Odometer label="오늘 모델 호출" value={42} note="$1.20 추정" />);
    expect(screen.getByRole('status', { name: '오늘 모델 호출: 42' })).toBeTruthy();
  });

  it('announces a stat tile reading and falls back to unavailable without inventing zero', () => {
    const { rerender } = render(<StatTile label="입력 토큰" value="300K" note="24시간 추정" />);
    const tile = screen.getByRole('status', { name: '입력 토큰: 300K' });
    expect(tile.textContent).toContain('300K');
    expect(tile.textContent).toContain('24시간 추정');

    rerender(<StatTile label="입력 토큰" value={null} />);
    const empty = screen.getByRole('status', { name: '입력 토큰: 읽을 수 없음' });
    expect(empty.textContent).toContain('—');
  });

  it('keeps the full gauge scale inside its SVG viewport', () => {
    const { container } = render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <Gauge label="일하는 세션" value={2} max={10} formatted="2" href="/agents" />
      </MemoryRouter>,
    );
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    const [, , width = 0, height = 0] = (svg?.getAttribute('viewBox') ?? '').split(' ').map(Number);
    for (const line of container.querySelectorAll('svg line')) {
      for (const [axis, bound] of [
        ['x1', width],
        ['x2', width],
        ['y1', height],
        ['y2', height],
      ] as const) {
        const coordinate = Number(line.getAttribute(axis));
        expect(coordinate, `${axis} should be inside the gauge viewport`).toBeGreaterThanOrEqual(0);
        expect(coordinate, `${axis} should be inside the gauge viewport`).toBeLessThanOrEqual(
          bound,
        );
      }
    }
  });

  it('keeps one comfortably-sized pipeline control per state', () => {
    render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <PipelineBar
          segments={[
            { key: 'pending', label: COCKPIT.pipeline.pending, count: 2, href: '/runs' },
            { key: 'active', label: COCKPIT.pipeline.active, count: 1, href: '/runs' },
          ]}
        />
      </MemoryRouter>,
    );
    expect(screen.getAllByTestId('pipeline-track-segment')).toHaveLength(2);
    expect(screen.getAllByRole('link')).toHaveLength(2);
    expect(screen.getByRole('link', { name: '대기: 2' }).className).toContain('min-h-6');
  });

  it('announces unavailable traces and pipeline counts without inventing zero readings', () => {
    render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <ActivityTrace samples={[]} available={false} note="사용량 불러오지 못함" />
        <PipelineBar
          available={false}
          segments={[
            { key: 'pending', label: COCKPIT.pipeline.pending, count: 0, href: '/runs' },
            { key: 'active', label: COCKPIT.pipeline.active, count: 0, href: '/runs' },
          ]}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('figure', { name: /최근 모델 활동: 읽을 수 없음/ }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: '대기: 읽을 수 없음' }).textContent).toContain('—');
  });

  it('keeps a partial activity reading available while announcing its provenance', () => {
    render(<ActivityTrace samples={[2]} available note="사용량 추정이 일부만 있음" />);

    expect(
      screen.getByRole('figure', {
        name: '최근 모델 활동: 지금 구간 호출 2회; 사용량 추정이 일부만 있음',
      }),
    ).toBeTruthy();
  });

  it('announces variable stage totals and retries', () => {
    render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <RunRings
          runs={[
            {
              id: 'r1',
              label: 'Deploy',
              stage: 7,
              totalStages: 7,
              stageWord: 'publish',
              attempt: 3,
              href: '/runs/r1',
            },
          ]}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', { name: 'Deploy: 7단계 중 7단계, 재시도 3회차' }),
    ).toBeTruthy();
  });

  it('announces lamp health without relying on color', () => {
    render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <StatusLamps
          lamps={[
            {
              key: 'store',
              label: 'Dolt 카드함',
              value: '정비 밀림',
              state: 'warning',
              href: '/health',
            },
            {
              key: 'feed',
              label: '실시간 소식',
              value: '끊김',
              state: 'unknown',
              href: '/activity',
            },
          ]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Dolt 카드함: 주의, 정비 밀림' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '실시간 소식: 알 수 없음, 끊김' })).toBeTruthy();
  });
});
