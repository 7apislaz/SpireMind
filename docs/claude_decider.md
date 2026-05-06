# Claude CLI 판단기

이 문서는 `scripts/claude_decider.js`를 사용해 SpireMind 의사결정 루프에 Claude CLI를 붙이는 방법을 정리한다.

## 전제 조건

Claude CLI가 설치되어 있고 인증되어 있어야 한다.

```bash
claude --help
claude auth
```

API 키 기반으로 쓰는 환경이면 `ANTHROPIC_API_KEY`를 셸에 설정한다.

## 단독 점검

CLI 호출 없이 어댑터 로딩만 확인한다.

```bash
node scripts/claude_decider.js --self-test
```

테스트용 고정 응답으로 JSON 정규화 경로를 확인한다.

```bash
SPIREMIND_CLAUDE_FAKE_DECISION='{"actions":[{"type":"end_turn","combat_card_id":null,"target_combat_id":null,"selected_action_id":null}],"selected_action_id":null,"reason":"test","confidence":1}' \
node scripts/claude_decider.js < /path/to/decision_request.json
```

## 벤치마크에서 사용

각 벤치마크의 `deciders/claude_local.json`은 Claude CLI command backend를 사용한다.

```bash
node scripts/run_benchmark.js \
  --benchmark-dir benchmarks/B0_NEOW_FIRST_COMBAT \
  --decider claude_local \
  --seed seed_0001 \
  --preflight
```

preflight가 통과하면 `--preflight`를 빼고 실행한다.

## 모델 변경

기본 모델 alias는 `sonnet`이다. 임시로 바꾸려면 환경 변수를 쓴다.

```bash
SPIREMIND_CLAUDE_MODEL=opus node scripts/run_benchmark.js \
  --benchmark-dir benchmarks/B0_NEOW_FIRST_COMBAT \
  --decider claude_local \
  --seed seed_0001
```

직접 decider JSON의 `model` 값을 바꿔도 된다. Claude CLI가 받는 alias 또는 전체 모델명을 넣는다.
