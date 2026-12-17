// 팩 탭(도시 팩이 순서표 [metadata] dashboard_tab으로 내놓는 화면) 한국어 문구.

import { COMMON } from './common';

export const PACK_TAB = {
  kind: '팩',
  loading: COMMON.loadingDots,
  refresh: COMMON.refresh,
  missing: (id: string) => `이 도시에 「${id}」 팩 탭이 없습니다.`,
  listFailed: '팩 탭 목록을 불러오지 못했습니다',
  // 보는 중(포인터가 화면 위)이라 바로 바꾸지 않고 기다리는 새 내용.
  liveWaiting: '새 내용 보기',
} as const;
