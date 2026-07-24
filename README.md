# YouTube AI 재생목록 정리기

저장해둔 유튜브 영상들을 제목/설명만으로 AI(Gemini 무료 티어)가 요약·분류하고,
사용자가 사이드패널에서 확인/수정한 뒤 확정하면 실제 유튜브 재생목록으로 정리해주는
크롬 확장 프로그램(Manifest V3)입니다. 자막을 읽지 않기 때문에 유튜브 API만으로
동작하고, LLM은 API 호출만 하면 되므로 직접 모델을 만들 필요가 없습니다.

## 폴더 구조

```
youtube-ai-organizer/
├── manifest.example.json      # manifest.json 템플릿 (커밋 대상, client_id는 플레이스홀더)
├── manifest.json              # 실제 사용 파일 (.gitignore 대상, 본인 client_id 채워서 사용)
├── icons/                     # 툴바 아이콘 (임시 플레이스홀더 포함)
├── background/
│   └── service-worker.js      # 전체 흐름을 조율하는 백그라운드 로직
├── lib/
│   ├── youtubeApi.js          # YouTube Data API v3 호출 모음
│   ├── geminiApi.js           # Gemini API(무료 티어) 호출 모음
│   └── storage.js             # chrome.storage.local 래퍼
├── sidepanel/                  # 분류 결과 검토·수정·확정 UI
│   ├── sidepanel.html
│   ├── sidepanel.css
│   └── sidepanel.js
└── options/                    # API 키 / 소스 재생목록 / 카테고리 설정 화면
    ├── options.html
    ├── options.css
    └── options.js
```

## 동작 흐름

1. "나중에 볼 동영상"은 유튜브의 특수 시스템 재생목록이라 API로 직접 읽을 수 없다. 대신
   (a) 좋아요 표시한 영상, (b) 사용자가 직접 골라둔 기존 재생목록 여러 개를 소스로 쓴다.
2. 옵션 페이지에서 Gemini API 키를 넣고, 소스(좋아요 포함 여부 + 소스 재생목록들)를 고르고,
   카테고리로 쓸 재생목록들을 체크한다(기본은 전체 선택, 아직 없는 카테고리는 텍스트로 직접 추가 가능).
3. 사이드패널에서 "새 영상 불러와서 분류하기"를 누르면:
   - 소스(좋아요 + 선택한 재생목록들)에서 아직 처리 안 한 영상만 골라 제목/설명을 가져오고
   - 영상마다 Gemini에 요약 + 카테고리(=재생목록 제목) 분류를 요청해 대기 목록(pendingItems)에 쌓는다.
4. 사이드패널에 분류 결과가 카드 형태로 나타나면, 카테고리를 원하는 대로 수정하고
   반영할 항목만 체크한다.
5. "선택한 항목 재생목록에 반영"을 누르면 카테고리 이름과 같은 재생목록을 찾거나 새로 만들어
   해당 영상을 추가한다. 소스 재생목록에서 온 영상은 원본 재생목록에서 삭제되어 이동하고,
   좋아요에서 온 영상은 옵션에서 "자동 좋아요 취소"를 켠 경우에만 좋아요가 취소된다.

## 처음 설정하는 방법

### 0) manifest.json 준비
`manifest.json`은 본인의 실제 OAuth client_id가 들어가는 파일이라 `.gitignore`로 제외되어
저장소에는 없습니다. 먼저 템플릿을 복사하세요.

```
cp manifest.example.json manifest.json
```

### 1) Google Cloud Console에서 OAuth 클라이언트 ID 만들기
- [Google Cloud Console](https://console.cloud.google.com/) 에서 새 프로젝트 생성
- "API 및 서비스 > 라이브러리"에서 **YouTube Data API v3** 사용 설정
- "API 및 서비스 > OAuth 동의 화면"에서 유형을 **외부**로 하고, 게시 상태는 **테스트**로 둔 채
  본인 구글 계정을 테스트 사용자로 추가 (이렇게 하면 구글의 별도 앱 심사 없이 바로 사용 가능)
- "사용자 인증 정보 > OAuth 클라이언트 ID 만들기"에서 애플리케이션 유형을 **Chrome 확장 프로그램**으로 선택하고,
  크롬에 이 확장을 압축해제 상태로 로드한 뒤 나오는 확장 프로그램 ID를 입력해 생성
- 발급된 클라이언트 ID를 `manifest.json`의 `oauth2.client_id`에 붙여넣기 (0단계에서 복사한
  `manifest.json`을 수정하는 것이지, 커밋되는 `manifest.example.json`을 수정하는 게 아닙니다)

### 2) Google AI Studio에서 무료 Gemini API 키 발급
- [Google AI Studio](https://aistudio.google.com/apikey) 접속 후 API 키 생성 (신용카드 등록 불필요)
- 무료 티어는 분당/일일 요청 수 제한이 있으므로, 영상이 아주 많다면 하루에 나눠서 동기화하는 걸 권장

### 3) 확장 프로그램 로드
- 크롬에서 `chrome://extensions` 접속 → 개발자 모드 켜기 → "압축해제된 확장 프로그램을 로드" →
  이 폴더(`youtube-ai-organizer`) 선택

### 4) 옵션 페이지에서 초기 설정
- 확장 프로그램 아이콘 우클릭 → "옵션"에서 Gemini API 키 입력, 소스(좋아요/재생목록) 및
  카테고리로 쓸 재생목록 체크 후 저장

## 알려진 제약 / 참고사항

- "나중에 볼 동영상" 재생목록은 API로 직접 접근이 안 되므로, 좋아요 표시한 영상과 사용자가
  직접 고른 기존 재생목록을 정리 대상으로 삼는 방식을 전제로 설계했습니다.
- 자막은 읽지 않고 제목/설명/채널명만으로 분류하므로, 설명이 부실한 영상은 분류 정확도가
  떨어질 수 있습니다.
- Gemini 무료 티어는 요청 속도 제한이 있어 영상이 많을 경우 한 번에 처리하는 데 시간이 걸립니다
  (service-worker.js에 영상당 약간의 딜레이를 넣어뒀습니다).
- 아이콘 파일은 임시 플레이스홀더이니 원하는 이미지로 교체하세요.
- 이 코드는 개인 사용을 전제로 한 뼈대 구현입니다. 다른 사람에게 배포하려면 OAuth 앱 심사,
  에러 처리 보강, UI 다듬기 등이 추가로 필요합니다.
