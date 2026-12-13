# 가짜 LLM 제공자 서버(개발자용 — 앱 안 대화 확인)

실제 API 키 없이 「앱 안 대화」의 호출·도구 반복·재시도·중지를 확인하기 위한 **이 PC 안 전용** 가짜 서버입니다.

- 실제 제공자와 통신하지 않습니다. 답은 각본대로 만든 글입니다.
- 세 형식을 흉내 냅니다: Anthropic Messages(`/v1/messages`), OpenAI 호환(`/v1/chat/completions`), OpenAI Responses(`/v1/responses`). 요청에 `stream: true`가 있으면 조각으로, 없으면 한 번에 답합니다.
- Responses 형식은 `input` 항목 배열을 읽습니다(사용자 글은 `role: "user"` 항목, 도구 결과는 `function_call_output` 항목이며 그림 파트가 있으면 결과 글 끝에 `[N image(s)]` 로 셉니다). 출력은 추론 항목(`encrypted_content` 가짜 값) 뒤에 메시지 또는 `function_call` 항목입니다. 조각 답은 `response.created` 로 시작해 `response.completed`(거절·길이 제한이면 `response.incomplete`)로 끝나며 `[DONE]` 줄은 없습니다.
- 모델 목록(`/v1/models`)도 줍니다: `mock`·`mock-fast`·`mock-old` 셋.
- Gemini 형식도 흉내 냅니다. 한 번에 답하는 `POST /v1beta/models/{모델}:generateContent`, 조각으로 답하는 `POST /v1beta/models/{모델}:streamGenerateContent?alt=sse`(`data:` 줄만 있고 `event:` 줄과 `[DONE]` 줄은 없습니다), 모델 목록 `GET /v1beta/models`(`gemini-mock-pro`·`gemini-mock-flash`·`embedding-mock` 셋)입니다. 키는 `x-goog-api-key` 헤더로 받습니다.
- Gemini 답에는 가짜 `thoughtSignature`(`sig-N`)가 붙습니다. 도구를 여럿 부르면 첫 호출 부분에만 붙고, 조각 답의 글에는 마지막에 글이 빈 부분으로 따로 옵니다. 받은 기록을 그대로 되돌려 보내지 않아 첫 `functionCall` 부분에 서명이 없으면 400 으로 거절합니다. `functionResponse.response` 가 객체가 아니거나, 호출 수와 바로 뒤 결과 수가 달라도 400 입니다.
- Gemini 사용량은 `promptTokenCount` 가 캐시 몫(`cachedContentTokenCount`, 두 번째 요청부터 9000)을 포함한 합이고, 생각 토큰(`thoughtsTokenCount`)은 출력과 따로 셉니다. 조각 답의 중간 조각에도 더 작은 사용량이 실리므로 마지막 값으로 덮어야 합니다.
- OpenRouter 모양도 흉내 냅니다. `POST /api/v1/chat/completions` 는 OpenAI 호환과 같은 요청을 받고(`reasoning.effort` 는 서버 창 기록에 찍힙니다), 답의 assistant 메시지에 `reasoning` 과 `reasoning_details`(가짜 서명 `sig-N`)를, 사용량에 `cost`·캐시 쓰기 토큰·추론 토큰을 싣습니다. 모델 목록 `GET /api/v1/models` 는 가격과 `supported_parameters` 가 있는 셋(`anthropic/claude-mock`·`openai/gpt-mock`·`vendor/no-tools-mock`)입니다.
- OpenRouter 경로는 기록에서 `tool_calls` 가 있는 assistant 메시지에 받은 `reasoning_details` 가 그대로 실려 있지 않으면 400 으로 거절합니다. 조각 답은 `: OPENROUTER PROCESSING` 주석 줄을 끼우고, 추론 글을 두 조각으로 나눈 뒤 서명만 든 조각을 따로 보내며, 끝 사유 뒤에 `choices` 가 빈 배열인 사용량 조각과 `[DONE]` 줄이 옵니다.
- 키는 비워 두거나 `mock-` 으로 시작하는 가짜 문자열을 씁니다. **실제 API 키를 넣지 마세요**(서버가 401 로 거절합니다).

## 실행

Node(18 이상)만 있으면 됩니다. npm 설치가 필요 없습니다.

```powershell
node dev\mock-llm\server.cjs                # 기본 포트 18090
node dev\mock-llm\server.cjs --port 18091   # 포트 변경(또는 $env:MOCK_LLM_PORT)
node dev\mock-llm\server.cjs --selftest     # 자체 점검(임시 포트, 확인 후 종료)
```

## 앱에서 쓰기

환경설정 「에이전트」 탭의 API 구획에서 프로필을 만듭니다.

| 칸 | 값 |
|---|---|
| 종류 | Claude, OpenAI 호환, OpenAI Responses(셋 다 받습니다) |
| 주소 | `http://127.0.0.1:18090/v1` |
| 모델 | `mock`(Gemini 는 `gemini-mock-pro`, 주소는 `http://127.0.0.1:18090` 아래 `/v1beta` 경로를 씁니다) |
| 키 | 비워 두거나 `mock-test` |

## 각본

대화 입력의 첫 낱말로 고릅니다.

| 입력 | 서버가 하는 일 |
|---|---|
| `/tool project_overview` | 그 도구를 한 번 부르고, 결과를 받으면 받은 글의 앞부분을 답합니다 |
| `/tool scene_read {"names":["씬 이름"]}` | 인자를 JSON 으로 줍니다 |
| `/two project_overview project_list` | 한 응답에 도구 둘을 부릅니다 |
| `/loop` | 결과를 받아도 같은 도구를 계속 부릅니다(반복 상한 확인) |
| `/err 429` · `/err 500 3` | 그 상태 코드를 한 번(또는 세 번) 돌려준 뒤 정상으로 답합니다(재시도 확인) |
| `/err200 1 키` | OpenRouter 경로만, 상태 200 에 `error` 본문(코드 502, `choices` 없음)을 한 번 돌려준 뒤 정상으로 답합니다. 조각 답이면 글 조각 한두 개 뒤에 `finish_reason: "error"` 조각과 `[DONE]` 으로 끝냅니다. 다른 경로에서는 보통 글입니다 |
| `/refuse` | 거절로 끝냅니다(Responses 는 `incomplete`, 사유 `content_filter`, 거절 파트 하나) |
| `/block` | Gemini 는 `candidates` 없이 `promptFeedback.blockReason`(`PROHIBITED_CONTENT`)으로 답합니다. 다른 형식은 `/refuse` 와 같습니다 |
| `/long` | 길이 제한으로 끝냅니다(Responses 는 `incomplete`, 사유 `max_output_tokens`) |
| `/slow 20` | 20초 기다렸다 답합니다(중지 확인) |
| `/story` | 긴 글을 답합니다(스트리밍으로 글이 흘러나오는지 확인) |
| `/cut` | 스트리밍 답을 절반쯤에서 한 번 끊습니다. 다시 시도하면 끝까지 답합니다 |
| 그 밖의 글 | 「가짜 제공자: (받은 글)」을 답합니다 |

서버 창에 요청마다 한 줄씩 기록됩니다(받은 도구 수, 본문 크기, 각본).
