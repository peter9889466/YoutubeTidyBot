# 프로젝트: 유튜브정리봇

## 개요
- 크롬 확장 프로그램(Manifest V3). 유튜브에 쌓인 영상을 AI로 요약·분류해서
  재생목록으로 자동 정리해주는 도구.
- "나중에 볼 동영상(Watch Later)"은 API로 못 읽으므로, 대신 (1) 좋아요 표시한 영상과
  (2) 사용자가 직접 고른 기존 재생목록 여러 개를 소스로 삼는다. 카테고리는 사용자가
  텍스트로 새로 정의하는 게 아니라 **사용자의 재생목록 제목을 그대로 카테고리로 쓴다**
  (옵션 페이지에서 체크박스로 다중 선택, 기본은 전체 선택 + 직접 입력으로 폴백 카테고리 추가 가능).
- **완전 무료 운영이 핵심 목표**: 유료 서버/유료 API 없이 Gemini API 무료 티어만 사용.
- **영상 자막(트랜스크립트)은 읽지 않는다.** 제목/설명/채널명 메타데이터만으로 분류한다.
  이건 의도된 설계 결정이며, "정확도를 위해 자막도 읽자"는 식으로 되돌리지 말 것.

## 기술 스택 / 제약
- 순수 JavaScript + Chrome Extension API만 사용. React, 번들러, 빌드 툴체인 도입 금지.
- `background/service-worker.js`는 ES 모듈이라 `manifest.json`에 `"type": "module"` 필수.
- UI는 사이드패널(`sidepanel/`)과 옵션 페이지(`options/`) 두 곳뿐. 둘 다 순수 HTML/CSS/JS.
- 외부 API는 딱 두 개만 호출한다: YouTube Data API v3(OAuth, `chrome.identity` 사용),
  Gemini API(API 키 방식, 무료 티어).
- 데이터 저장은 `chrome.storage.local`만 사용하고, 항상 `lib/storage.js`의 래퍼 함수를 거친다.
- MV3 서비스워커는 오래/오래 실행되면 도중에 강제 종료될 수 있다는 전제를 깔고 짠다
  (자세한 내용은 아래 핵심 설계 결정 8번).

## 폴더 구조 (현재)
```
manifest.json
README.md
PAINPOINT.md                   # 과거 코드 리뷰에서 찾은 버그와 수정 기록 (히스토리 로그)
background/service-worker.js   # 메시지 핸들러 + 전체 흐름 조율 (동기화 → AI 분류 → 재생목록 반영)
lib/youtubeApi.js              # YouTube Data API 호출 + 에러 메시지 한국어화
lib/geminiApi.js               # Gemini API 호출 + 프롬프트
lib/storage.js                 # chrome.storage.local 래퍼
sidepanel/                     # 분류 결과 검토·수정·확정 UI
options/                       # API 키 / 소스 / 카테고리 설정 화면
icons/                         # 임시 플레이스홀더 아이콘
```

## 핵심 설계 결정 — 바꾸지 말 것
1. "나중에 볼 동영상"(Watch Later, playlist ID `WL`)은 유튜브 시스템 재생목록이라
   `playlistItems.list`로 직접 못 읽는다(구글이 2016년경 서버 단에서 차단, API 키/OAuth
   스코프를 바꿔도 우회 불가). 콘텐츠 스크립트로 youtube.com DOM을 긁어서 Watch Later에
   접근/삭제하는 방식(다른 확장 프로그램들이 쓰는 방식)은 추가하지 말 것 — 이 프로젝트의
   설계 원칙(스크래핑 금지) 위반이고, YouTube 페이지 구조 변경에 취약하며, 반복 자동 클릭은
   계정 어뷰징 감지 위험도 있음.
2. 대신 소스는 두 가지를 병행한다: (a) 좋아요 표시한 영상(`videos.list?myRating=like`,
   `settings.useLikedVideos` 토글, 기본 켜짐), (b) 사용자가 옵션 페이지에서 체크한 기존
   재생목록 여러 개(`sourcePlaylists`). 소스 재생목록에서 가져온 영상은 확정 시 원본
   재생목록에서 삭제되고 새 카테고리 재생목록으로 **이동**한다(복사 아님) — 원본과 목적지
   재생목록이 같으면 아무 것도 하지 않는다. 좋아요에서 온 영상은 원본이 없으므로 그냥
   카테고리 재생목록에 추가되고, `settings.autoUnlike`가 켜져 있을 때만 좋아요가 취소된다
   (기본값 꺼짐).
3. 카테고리는 사용자가 매번 텍스트로 새로 정의하는 게 아니라 **사용자의 실제 재생목록
   제목**을 그대로 쓴다(`categoryPlaylists`, 옵션 페이지 체크박스, 기본 전체 선택).
   아직 재생목록으로 존재하지 않는 카테고리를 쓰고 싶으면 `categories`(수동 폴백 목록,
   쉼표 구분 텍스트 입력)에 직접 추가하면 되고, Gemini가 새 카테고리를 제안하면 자동으로
   이 폴백 목록에 들어간다. 최종 카테고리 목록은 `storage.js`의 `getEffectiveCategories()`
   (재생목록 제목 + 수동 폴백, 중복 제거)를 항상 거친다.
4. 자막/캡션 관련 API 호출 코드를 추가하지 말 것 (1번 설계 결정 참고).
5. Gemini 무료 티어는 분당 요청 수 제한이 있다. `service-worker.js`의 영상별
   `sleep(1500)`은 의도적인 것이니 제거하지 말 것.
6. API 키를 코드에 하드코딩하지 않는다. 항상 옵션 페이지에서 사용자가 입력해
   `storage.local`에 저장(BYOK 방식).
7. AI 분류 결과는 항상 `pendingItems`(대기 목록)에 먼저 쌓이고, 사용자가 사이드패널에서
   확인·수정한 뒤 "확정"을 눌러야만 실제 유튜브 재생목록에 반영된다(재생목록 이동/삭제,
   좋아요 취소 포함). 이 확인 단계를 생략하고 자동으로 반영하는 로직은 추가하지 말 것.
8. **MV3 서비스워커 수명 문제 — 실제로 겪은 버그.** `syncVideos()`가 영상마다 `sleep(1500)`을
   두고 순차 처리하는데, 영상 수가 많으면 서비스워커가 도중에 강제 종료되어 응답을 못 보내고
   "A listener indicated an asynchronous response by returning true, but the message channel
   closed before a response was received" 오류가 났다(게다가 당시엔 루프가 다 끝난 뒤에야
   결과를 저장해서, 죽으면 이미 분류한 결과까지 통째로 날아갔다). 그래서:
   - 한 번의 `SYNC_VIDEOS` 호출에서는 `MAX_VIDEOS_PER_SYNC`(현재 20)개까지만 처리하고,
     남은 영상이 있으면 사용자가 "새 영상 불러와서 분류하기"를 다시 눌러 이어서 처리하게 한다.
   - 분류 결과는 루프 안에서 **영상 하나 처리할 때마다 즉시** `pendingItems`/
     `processedVideoIds`에 저장한다(끝까지 모아뒀다가 한 번에 저장하지 않는다).
   이 배치 크기 제한과 즉시 저장 방식을 "느리다"거나 "코드가 단순해 보인다"는 이유로
   되돌리지 말 것 — 되돌리면 이 버그가 재발한다.
9. `lib/youtubeApi.js`의 `describeApiError()` / `KNOWN_ERROR_MESSAGES`는 YouTube API가 돌려주는
   raw JSON 에러를 사용자가 읽을 수 있는 한국어 메시지로 바꿔준다(예: `channelNotFound` →
   "이 구글 계정에는 아직 YouTube 채널이 없습니다..."). 새로운 API 오류 케이스를 알게 되면
   이 테이블에 추가할 것 — 에러 바디를 그대로 사용자에게 노출하거나 조용히 삼키지 말 것.

## 코딩 컨벤션
- 주석과 UI 텍스트는 한국어로.
- 클래스 없이 함수형 스타일 유지.
- 에러는 `throw` 하고, UI 쪽에서 잡아서 사용자에게 메시지로 보여준다
  (`console.error` + 화면에 오류 문구 표시, 조용히 삼키지 않기).
- 새 파일을 만들 땐 기존 폴더 구조(`lib/`, `background/`, `sidepanel/`, `options/`) 규칙을 따른다.

## 저장소 관리
- `manifest.json`은 실제 OAuth `client_id`가 들어가는 로컬 전용 파일이라 `.gitignore`
  대상이다. 커밋되는 건 플레이스홀더 client_id가 든 `manifest.example.json`뿐 — 새로
  받은 사람은 이 파일을 `manifest.json`으로 복사한 뒤 본인 client_id를 채워 넣는다.
  `manifest.json`의 구조(권한/백그라운드/side_panel 등)를 바꿀 때는 `manifest.example.json`도
  함께 갱신할 것 (client_id 줄만 빼고 나머지는 항상 동기화 상태 유지).

## 아직 안 된 것 / 다음 작업 후보
- [ ] Google Cloud Console에서 실제 OAuth 클라이언트 ID를 발급받아 로컬 `manifest.json`
      (`.gitignore` 대상, `manifest.example.json`을 복사해서 생성)에 채워 넣어야 함.
- [ ] 아이콘이 임시 플레이스홀더 (icons/icon16·48·128.png) — 실제 디자인으로 교체.
- [ ] 에러 처리/재시도 로직 보강 필요. YouTube API의 알려진 오류(예: `channelNotFound`)는
      한국어 안내 메시지로 바꿔주도록 처리했지만(핵심 설계 결정 9번), 그 외 네트워크 실패,
      Gemini 응답 파싱 실패 등에 대한 재시도 로직은 아직 없음.
- [ ] `MAX_VIDEOS_PER_SYNC`(현재 20)는 임의로 정한 값. 실사용하면서 서비스워커가 강제 종료
      없이 안전하게 끝낼 수 있는 상한인지 계속 확인하고 필요하면 조정할 것.
- [ ] 자동화 테스트 없음.

## 테스트 방법
- 별도 빌드 스텝 없음. `chrome://extensions` → 개발자 모드 켜기 →
  "압축해제된 확장 프로그램을 로드"로 이 폴더 선택해서 바로 테스트.
