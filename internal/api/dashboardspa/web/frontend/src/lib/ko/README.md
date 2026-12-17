# 대시보드 한국어 문구

대시보드 화면 글자는 모두 이 폴더의 사전에서 가져옵니다. 한국어 한 가지만 씁니다(언어 전환 없음).

- `common.ts`: 메뉴 이름, 상태값(카드·담당·진행), 공통 버튼과 안내
- 화면마다 파일 하나: `home.ts`, `attention.ts`, `beads.ts`, `agents.ts`, `runs.ts`, `mail.ts`, `activity.ts`, `health.ts`, `session.ts`
- 화면 코드에 영어 문장을 직접 쓰지 않습니다. `noEnglish.test.ts`가 JSX 글자와 사람에게 보이는 속성(title, aria-label, placeholder, label …)을 검사하고, 허용 목록에 없는 영어 낱말이 있으면 실패합니다.

## 용어표

| 영어                                  | 한국어                       |
| ------------------------------------- | ---------------------------- |
| city                                  | 도시                         |
| bead                                  | 카드                         |
| bead store / queue                    | 카드함                       |
| rig                                   | 저장소                       |
| agent / worker                        | 담당                         |
| session                               | 세션                         |
| formula                               | 순서표                       |
| run (formula run)                     | 진행                         |
| step / stage                          | 단계                         |
| iteration / attempt                   | 회차                         |
| dependencies                          | 연결                         |
| verdict / outcome                     | 판정                         |
| human gate / decision                 | 사람 관문(승인)              |
| pack                                  | 팩                           |
| needs you                             | 내 차례                      |
| attention                             | 살필 것                      |
| escalation                            | 도움 요청                    |
| mail                                  | 메일                         |
| activity / events                     | 활동 / 사건                  |
| health                                | 상태                         |
| supervisor                            | 관리자(supervisor)           |
| sling                                 | 맡기기                       |
| nudge                                 | 재촉                         |
| assignee                              | 담당                         |
| open / in progress / blocked / closed | 열림 / 진행 중 / 막힘 / 닫힘 |
| Workers active                        | 일하는 담당                  |
| read-only                             | 읽기 전용                    |

## 남기는 영어

고유 이름(Plasma City, Rex, Dolt, Git, SSE), 단위와 약어(KB·MB·GB, CPU, RSS, PR, ID, JSON, API), 카드·담당·순서표의 실제 이름과 ID, 명령어(`pc …`)와 내부 키는 바꾸지 않습니다.
