---
title: proxied 도시를 pc 관리 Dolt(네이티브 store)로 되돌리기
description: Plasma City(v1.5.2 기반)에서 bd 프록시(proxied-server) 도시를 pc 관리 dolt_mode=server 도시로 바꿔 작업 DB 조회를 bd CLI 대신 네이티브 store로 하는 절차와 되돌리기.
---

# proxied 도시를 pc 관리 Dolt로 되돌리기 (Plasma)

> **왜:** v1.5.2 계열에서 `dolt_mode: proxied-server` 스코프는 라이브러리 버전과
> 무관하게 항상 bd CLI(조회마다 `bd` 프로세스 하나)로 읽는다
> (`internal/beads/factory.go` `persistedDoltModeRefusal`, 원본
> gastownhall/gascity#10028). 원본 main의 proxied 네이티브 레인(#6533, +24k줄,
> 기본 꺼짐)은 v1.5.2 분기 하루 뒤에 들어와 이 포크에 없다.
> `pc init --beads-transport direct`(bd가 띄우는 server)도 pc가 접속 대상을
> 모르므로 `identity_match`를 확인하지 못해 bd CLI에 남는다.
> 네이티브 store가 열리는 것은 **pc가 직접 띄우는 dolt**
> (`pc.endpoint_origin: managed_city` + `dolt_mode: server`) 뿐이다.
>
> **데이터는 옮기지 않는다.** 두 방식 모두 같은 `<city>/.beads/dolt`를 쓰고,
> 바뀌는 것은 메타데이터와 누가 dolt를 띄우느냐뿐이다. 스키마 마이그레이션 없음.

## 시험 도시 결과 (2026-12-21, bd 1.3.4, dolt 2.7.8)

| | proxied (전) | pc 관리 (후) |
|---|---|---|
| `pc doctor` beads-store | `bd-owned proxied store (bd CLI front door)` | `store accessible` |
| 감독(`pc supervisor run`)의 bd 생성 / 20초 | 22 | 1 (`bd context --json`) |
| 맨 `bd list/create`, `pc bd create`, API 조회 | 정상 | 정상 |
| `pc stop` 뒤 남는 dolt | — | 없음 |

## 절차

```bash
CITY=~/cities/<city>
TS=$(date +%Y%m%d-%H%M%S)

# 0. 백업 (APFS면 cp -c 로 순간 복제)
cp -c -R "$CITY/.beads" "$CITY/.beads.bak-$TS-native"
cp "$CITY/.pc/scope-ownership.json" "$CITY/.pc/scope-ownership.json.bak-$TS-native"

# 1. 도시 정지 → bd 프록시·dolt가 내려갔는지 확인
pc stop "$CITY"
pgrep -fl "$CITY/.beads/dolt"        # 아무것도 없어야 함 (있으면: (cd $CITY && bd dolt stop))

# 2. bd 메타데이터를 server 모드로 (데이터 그대로, proxied 사이드카만 삭제)
(cd "$CITY" && bd migrate from-proxied-server-to-server --dry-run)
(cd "$CITY" && bd migrate from-proxied-server-to-server)

# 3. pc 관리형 표시 추가 (.beads/config.yaml 기존 내용은 그대로 두고 덧붙임)
cat >> "$CITY/.beads/config.yaml" <<'YAML'
issue_prefix: <도시 접두사, 예: ca>
pc.endpoint_origin: managed_city
pc.endpoint_status: verified
dolt.auto-start: false
YAML

# 4. 소유 기록에서 city 항목 삭제 (bd 소유 → pc 소유)
python3 - "$CITY/.pc/scope-ownership.json" <<'PY'
import json, sys
p = sys.argv[1]; d = json.load(open(p)); d["scopes"].pop("city", None)
json.dump(d, open(p, "w"), indent=2)
PY

# 5. 시작 → pc가 dolt를 직접 띄움
pc start "$CITY"
pgrep -fl "__gc-managed-dolt-scope-watchdog|$CITY/.pc/runtime/packs/dolt"
pc doctor | grep beads-store        # "store accessible" 이어야 함
```

## 되돌리기

원래의 정방향 명령이 그대로 되돌리기다(시험 도시에서 확인).

```bash
pc stop "$CITY"
pc beads city migrate-proxied --dry-run
pc beads city migrate-proxied        # city: migrated, bd ping ok
pc start "$CITY"
```

그래도 안 되면 0단계 백업(`.beads.bak-…`, `scope-ownership.json.bak-…`)을
도시 정지 상태에서 되돌려 놓는다.

## 주의

- `beads = "city"` 리그는 저장소가 없으므로 이 절차의 대상이 아니다
  (`pc beads city migrate-proxied`도 건너뛴다).
- 담당 세션이 직접 부르는 `bd`는 pc가 내보내는 `.beads/dolt-server.port`로
  pc 관리 dolt에 붙는다.
- bd의 프록시용 백업(`.beads/backup`)은 더 쓰이지 않는다. 백업 경고는
  `pc doctor`의 dolt-backup 항목을 따른다.
