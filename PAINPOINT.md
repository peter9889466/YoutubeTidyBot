# PAINPOINT — 코드 리뷰에서 발견된 문제와 수정 내역

전체 코드(`manifest.json`, `background/service-worker.js`, `lib/*`, `sidepanel/*`, `options/*`)를
리뷰하며 발견한 문제 5건과 수정 내용을 기록한다.

## 1. [보안] 사이드패널 innerHTML XSS

- **파일**: `sidepanel/sidepanel.js`
- **문제**: 영상 제목/요약을 이스케이프 없이 템플릿 문자열로 만들어 `innerHTML`에 그대로 삽입했다.
  ```js
  info.innerHTML = `
    <p class="title" title="${item.title}">${item.title}</p>
    <p class="summary">${item.summary || ""}</p>
  `;
  ```
  영상 제목은 유튜브 업로더가 임의로 정하는 값이라 사실상 외부 입력이다. 제목에
  `<img src=x onerror=...>` 같은 HTML을 넣고 그 영상을 소스 재생목록에 올려두면,
  사이드패널이 렌더링될 때 스크립트가 실행된다. 이 확장 프로그램은 `chrome.identity`
  OAuth 토큰과 저장된 Gemini API 키에 접근 가능한 컨텍스트이므로 심각도가 낮지 않다.
- **수정**: `innerHTML` 대신 `document.createElement` + `textContent`로 DOM을 직접 구성.
  툴팁용 `title` 속성도 문자열 보간이 아니라 `titleEl.title = item.title`로 프로퍼티 대입.

## 2. [보안] 옵션 페이지 innerHTML XSS

- **파일**: `options/options.js`
- **문제**: 재생목록 제목을 이스케이프 없이 `innerHTML`로 삽입.
  ```js
  playlistSelectEl.innerHTML = res.playlists
    .map((p) => `<option value="${p.id}">${p.title}</option>`)
    .join("");
  ```
  1번과 동일한 패턴의 취약점 (재생목록 제목도 공동 관리 재생목록이면 제3자가 정할 수 있음).
- **수정**: `document.createElement("option")` + `textContent`/`value` 프로퍼티 대입으로 교체.
  저장된 소스 재생목록을 복원하는 `loadCurrentSettings()`의 `<option>` 생성부도 동일하게 수정.

## 3. [로직 버그] 분류 실패 영상이 영구히 스킵됨

- **파일**: `background/service-worker.js`
- **문제**: `syncVideos()`에서 Gemini 분류가 실패한 영상은 `catch` 블록에서 콘솔 로그만 남기고
  `pendingItems`에는 추가하지 않지만, 루프가 끝난 뒤
  `addProcessedVideoIds(videos.map((v) => v.videoId))`가 성공/실패 구분 없이 **모든** 영상을
  처리 완료로 표시했다. 즉 Gemini API가 일시적 오류(429, 네트워크 오류 등)를 반환한 영상은
  사용자 화면에 뜨지 않고, 다음 동기화 때도 `processedVideoIds`에 이미 있어 재시도되지 않고
  영구히 스킵된다.
- **수정**: 분류에 성공한 영상 ID만 `succeededVideoIds` 배열에 모아서
  `addProcessedVideoIds(succeededVideoIds)`를 호출하도록 변경. 실패한 영상은 다음 `SYNC_VIDEOS`
  호출 때 다시 시도된다. 반환값 `added`도 실제 성공 건수 기준으로 통일.

## 4. [로직 버그] 재생목록 50개 초과 시 페이지네이션 누락

- **파일**: `lib/youtubeApi.js`
- **문제**: `listMyPlaylists`가 `maxResults: 50`만 요청하고 `nextPageToken`을 처리하지 않았다.
  같은 파일의 `listPlaylistVideoIds`는 페이지네이션을 제대로 구현했는데 이 함수만 누락됨.
  영향 범위:
  - 옵션 페이지의 소스 재생목록 드롭다운에 51번째 이후 재생목록이 안 보임.
  - `getOrCreatePlaylistByTitle`(카테고리별 재생목록 찾기/생성)이 내부적으로
    `listMyPlaylists`를 재사용하는데, 51번째 이후에 있는 기존 카테고리 재생목록을 못 찾아서
    같은 이름의 재생목록을 중복 생성할 수 있었음.
- **수정**: `listPlaylistVideoIds`와 동일한 `do...while` + `pageToken` 패턴을 적용해 전체
  재생목록을 끝까지 수집하도록 변경.

## 5. [컨벤션 위반] storage.js 래퍼를 거치지 않고 chrome.storage.local 직접 호출

- **파일**: `sidepanel/sidepanel.js`, `options/options.js`
- **문제**: `CLAUDE.md`에 "데이터 저장은 `chrome.storage.local`만 사용하고, 항상 `lib/storage.js`의
  래퍼 함수를 거친다"는 규칙이 있는데도, 두 파일 모두 `chrome.storage.local.get/set`을 직접
  호출하고 있었다. 지금 당장은 동작에 문제가 없지만, `storage.js`의 `DEFAULTS` 값이나 향후
  추가될 마이그레이션/검증 로직이 이 경로들에는 적용되지 않아 저장 형식이 어긋날 위험이 있었다.
- **수정**:
  - `sidepanel.js`: `chrome.storage.local.get("categories")` 직접 호출을
    `lib/storage.js`의 `getCategories()`로 교체.
  - `options.js`: 설정/카테고리 읽기·쓰기를 각각 `getSettings()` / `setSettings()` /
    `getCategories()` / `setCategories()`로 교체.

## 검증

- 별도 빌드 단계가 없는 프로젝트라 `chrome://extensions`에서 압축해제 로드 후 수동 테스트 필요
  (자동화 테스트 없음, `CLAUDE.md`에 기존에도 명시된 TODO).
- 이번 수정은 모두 기존 데이터 스키마·메시지 프로토콜을 바꾸지 않는 범위 내에서 이루어졌으므로
  기존 저장 데이터와 호환된다.
