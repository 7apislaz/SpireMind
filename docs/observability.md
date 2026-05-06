# Observability: 라이브 TUI와 추론 캡처

이 문서는 SpireMind 런을 진행 중에 들여다보고, 끝난 뒤 LLM이 어떤 프롬프트로 어떻게 답했는지를 다시 확인하는 두 가지 도구를 설명한다.

## 1. 추론 캡처 — `reasoning.jsonl`

`bridge/spiremind_decision_loop.js`가 `command` 모드 디사이더(`claude_local`, `llm_current`, `local_http_example` 등)를 호출할 때마다, `<runLogDir>/logs/reasoning.jsonl`에 한 줄을 추가한다. `logs/` 폴더는 자동으로 생성되며, 루트 `.gitignore`에 등록되어 커밋되지 않는다. 이 파일은 LLM 호출의 *원본 입출력*을 보존한다(정규화 전).

각 줄은 하나의 결정에 대응하며 다음 키를 갖는다.

| 필드 | 설명 |
|---|---|
| `decided_at` | 결정 시작 ISO 타임스탬프 |
| `decision_ms` | 결정에 걸린 총 시간(ms) |
| `play_session_id` | 현재 플레이 세션 ID |
| `state_version`, `state_id`, `phase` | 결정 입력 스냅샷 식별자 |
| `decider_type` | `command`(현재 유일한 LLM 모드) |
| `command`, `command_args` | 실제 spawn된 명령과 인자 |
| `model` | `--model` 인자에서 추출 |
| `prompt` | LLM에 보낸 완전한 프롬프트 텍스트 |
| `response_raw` | 디사이더 stdout 원문(파싱 전) |
| `response_stderr` | 디사이더 stderr 원문 |
| `exit_code` | 자식 프로세스 종료 코드 (timeout 시 `null`) |
| `selected_action_id` | 정상 응답일 때만 채워짐 |
| `truncated` | 어떤 필드라도 256KB 이상이라 잘렸으면 `true` |
| `error` | 실패한 호출에서만 |

### 끄는 방법

대용량 런이나 비용/디스크 우려가 있을 때:

```bash
SPIREMIND_DISABLE_REASONING_LOG=1 node scripts/run_benchmark.js ...
```

이 환경변수가 `1`이면 `reasoning.jsonl`은 만들어지지 않는다. 다른 로그(`decisions.jsonl`, `agent_events.jsonl`, `combat_log.jsonl`)는 영향을 받지 않는다.

### 사후 검토 예시

```bash
# 가장 최근 결정의 프롬프트 보기
tail -n 1 logs/reasoning.jsonl | jq -r '.prompt'

# 응답이 비어있던 결정만 추리기
jq -c 'select(.response_raw == "")' logs/reasoning.jsonl

# 결정당 평균 시간
jq -s 'map(.decision_ms) | add/length' logs/reasoning.jsonl
```

## 2. 라이브 TUI — `scripts/spiremind_tui.js`

벤치마크 런이 도는 동안 옆 터미널에서 띄워 두면 페이즈/HP/패/적/마지막 결정·이유를 200ms 주기로 갱신해 보여준다.

### 실행

```bash
# 가장 최근에 갱신된 런 자동 추적(권장)
node scripts/spiremind_tui.js

# 특정 런 디렉토리 직접 지정
node scripts/spiremind_tui.js --run-log-dir benchmarks/B0_NEOW_FIRST_COMBAT/runs/seed_0001/claude_local_run_001

# 브리지 HTTP에서도 보강(라이브 상태 폴링)
node scripts/spiremind_tui.js --bridge-url http://127.0.0.1:17832
```

### 옵션

| 옵션 | 의미 |
|---|---|
| `--run-log-dir <dir>` | 직접 런 디렉토리 지정 |
| `--bridge-url <url>` | 브리지 HTTP 폴링(선택) |
| `--watch-latest` | `benchmarks/B*/runs/*/<decider>_run_*` 중 mtime 최신 자동 추적 |
| `--refresh-ms <n>` | 갱신 주기. 기본 200 |
| `--no-color` | ANSI 색상 끄기 |
| `--self-test` | 가짜 런 디렉토리로 렌더 검증(비대화) |

### 키 바인딩

| 키 | 동작 |
|---|---|
| `q` 또는 `Ctrl-C` | 종료(원래 화면 복원) |
| `r` | 강제 리드로우 |
| `p` | 일시정지/재개 |

### 데이터 소스

- `<runLogDir>/agent_events.jsonl` — 결정/스테일 트레이스, 가장 최근 줄에서 페이즈/플레이어/적 추출
- `<runLogDir>/benchmark_run_summary.json` — 런 헤더(벤치마크 ID, 시드, 디사이더, 상태)
- `<runLogDir>/reasoning.jsonl` — 캡처 라인 수와 마지막 갱신 시간 표시
- 옵션으로 `GET /state/current`, `GET /action/latest`(브리지 HTTP) 1Hz 폴링

데이터가 없거나 JSON 파싱 실패 줄이 있어도 TUI는 크래시하지 않는다(파싱 실패 줄 수만 표기하고 계속 동작).

## 3. 동작하지 않을 때

- **`reasoning.jsonl`이 안 만들어진다**: `SPIREMIND_DISABLE_REASONING_LOG`가 켜져 있는지, `--run-log-dir`이 지정됐는지, 디사이더가 `--mode command`(즉 LLM 호출)인지 확인. heuristic 모드는 LLM 호출이 없어 캡처 대상이 아니다.
- **TUI에 "관찰할 런 디렉토리를 찾지 못했습니다"**: 아직 벤치마크 런이 한 번도 돌지 않았거나, `benchmarks/` 디렉토리 구조가 표준과 다르다. `--run-log-dir`을 직접 지정해 우회할 수 있다.
- **TUI에 빈 값이 많다**: `agent_events.jsonl`이 아직 비어 있다(첫 결정 전). 혹은 결정이 `stale_decision`만 누적되어 `latest_action`이 `null`인 상태. 정상이며, 결정이 `applied`되면 채워진다.
