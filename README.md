# usage-lens — Claude Code 사용량 렌즈 플러그인

Claude Code 채팅 옆 칸에 **이 세션의 토큰 사용**(문맥 창 %, 에이전트 종류별 토큰·캐시 읽기 비율)과 **최근 7일 에이전트별 사용량**을 보여 주고, 일하는 방식(구조)에 대한 **피드백**을 남기게 하는 플러그인입니다. 숫자 분석은 명령줄 도구 [ccusage-lens](https://github.com/eunchaipark/claude-method-lab)가 하고, 플러그인은 그것을 부르는 화면입니다. 피드백은 분석기와 같은 곳(`~/.ccusage-lens/feedback.json`)에 쌓여 분석기의 보고서·웹 화면에서도 보입니다.

## 설치

Claude Code 터미널 세션의 입력 줄에서:

```
/plugin install usage-lens --marketplace eunchaipark/claude-method-lab-plugin
```

마켓플레이스를 더할지 물으면 `y`, 그다음 범위(user 권장)를 고릅니다. 셸에서는:

```
claude plugin install usage-lens --marketplace eunchaipark/claude-method-lab-plugin
```

필요한 것: [uv](https://docs.astral.sh/uv/) (`uvx`로 ccusage-lens를 GitHub에서 받아 돌립니다). ccusage-lens 저장소를 받아 둔 사람은 플러그인 설정 `repo`에 그 폴더를 적으면 받지 않고 그 폴더에서 돌립니다.

## 쓰는 법

| 명령 | 하는 일 |
|---|---|
| `/lens` | '사용량 렌즈' 칸을 연다 — 이 세션, 최근 7일 에이전트별, 피드백 목록, '새로 고침'·'분석' 버튼 |
| `/lens-feedback #태그 글` | 구조 피드백을 남긴다. 예: `/lens-feedback #읽기 에이전트가 시작할 때 읽는 문서가 너무 크다` |
| `/lens-analyze` | 분석기의 규칙(캐시 읽기 과다, 메인 세션 문맥 누적, 에이전트 시작 비용, 정리·넘김 비용 …)으로 분석해 근거 숫자와 함께 Claude 피드백으로 저장. 이 세션 문맥이 40%를 넘었는지도 본다 |

매 턴이 끝나면 상태줄에 `렌즈 문맥 32%`처럼 보이고, 문맥이 40%를 넘으면 한 번 알림을 띄웁니다(방법론 v4 규칙: 40%면 NEXT.md를 쓰고 새 세션으로 교대).

세션 시작·`/lens`·`/lens-analyze` 때 지금 방법론 버전(`ccusage-lens version list`에서 오늘 날짜가 든 것)의 `ccusage-lens retro <버전> --json`을 하루 한 번 돌려, 성공 기준을 모두 넘었거나 개선 후보가 있으면 칸 맨 위에 `회고 권장: <후보 1> — ccusage-lens retro <버전>` 한 줄을 띄우고 세션마다 한 번 알립니다. retro가 없거나 실패하면 아무것도 띄우지 않습니다.

## 바뀐 점

- 0.3.0: 문맥 알림 60% → 40%(v4 교대 규칙), '회고 권장' 한 줄 알림(retro 결과 하루 캐시).

## 개인정보

대화 본문은 읽지 않고 옮기지 않습니다. 플러그인이 보는 것은 이 세션의 사용량 숫자와 ccusage-lens가 내는 숫자뿐입니다.

라이선스: 미정.
