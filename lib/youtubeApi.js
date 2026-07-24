// YouTube Data API v3 호출을 모아둔 모듈.
// 주의: "나중에 볼 동영상(Watch Later)"은 유튜브의 특수 시스템 재생목록이라
// 공식 API로 조회가 안 됨. 그래서 대신 두 가지를 소스로 쓴다:
//   1) "좋아요 표시한 동영상" (videos.list?myRating=like, 정식 지원됨)
//   2) 사용자가 직접 만든 일반 재생목록 여러 개 (options 페이지에서 다중 선택)

const API_BASE = "https://www.googleapis.com/youtube/v3";

// 확장 프로그램 자신의 정체성으로 로그인/인가 받기 (사용자 = 본인, 테스트 모드 OAuth로 충분)
export function getAuthToken({ interactive = true } = {}) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError || !token) {
        reject(chrome.runtime.lastError || new Error("토큰을 가져오지 못했습니다."));
        return;
      }
      resolve(token);
    });
  });
}

// 알려진 오류 reason -> 사용자에게 보여줄 한국어 안내 메시지
const KNOWN_ERROR_MESSAGES = {
  channelNotFound:
    "이 구글 계정에는 아직 YouTube 채널이 없습니다. youtube.com에 그 계정으로 로그인해서 채널을 먼저 만든 뒤 다시 시도하세요."
};

// 실패 응답(res)에서 사람이 읽을 수 있는 에러 메시지를 만든다.
async function describeApiError(res, fallbackLabel) {
  const body = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return `${fallbackLabel} (${res.status}): ${body}`;
  }
  const reason = parsed.error?.errors?.[0]?.reason;
  if (reason && KNOWN_ERROR_MESSAGES[reason]) {
    return KNOWN_ERROR_MESSAGES[reason];
  }
  return `${fallbackLabel} (${res.status}): ${parsed.error?.message || body}`;
}

async function apiFetch(path, token, params = {}) {
  const url = new URL(`${API_BASE}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    throw new Error(await describeApiError(res, "YouTube API 오류"));
  }
  return res.json();
}

// 사용자의 재생목록 목록 (소스/카테고리 선택용, options 페이지에서 사용)
export async function listMyPlaylists(token) {
  let pageToken = "";
  const playlists = [];
  do {
    const data = await apiFetch("/playlists", token, {
      part: "snippet",
      mine: "true",
      maxResults: 50,
      ...(pageToken ? { pageToken } : {})
    });
    playlists.push(
      ...data.items.map((item) => ({
        id: item.id,
        title: item.snippet.title
      }))
    );
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return playlists;
}

// 특정 재생목록에 들어있는 항목들 (playlistItemId + videoId, 페이지네이션 처리)
// playlistItemId는 나중에 이 재생목록에서 항목을 삭제(이동)할 때 필요하다 (videoId만으로는 삭제 불가).
export async function listPlaylistItems(token, playlistId) {
  let pageToken = "";
  const items = [];
  do {
    const data = await apiFetch("/playlistItems", token, {
      part: "contentDetails",
      playlistId,
      maxResults: 50,
      ...(pageToken ? { pageToken } : {})
    });
    items.push(
      ...data.items.map((i) => ({
        playlistItemId: i.id,
        videoId: i.contentDetails.videoId
      }))
    );
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return items;
}

// "좋아요 표시한 동영상" 목록. videos.list라서 snippet(제목/설명/채널명)을 한 번에 받는다.
export async function listLikedVideos(token) {
  let pageToken = "";
  const videos = [];
  do {
    const data = await apiFetch("/videos", token, {
      part: "snippet",
      myRating: "like",
      maxResults: 50,
      ...(pageToken ? { pageToken } : {})
    });
    videos.push(
      ...data.items.map((item) => ({
        videoId: item.id,
        title: item.snippet.title,
        channelTitle: item.snippet.channelTitle,
        description: (item.snippet.description || "").slice(0, 500)
      }))
    );
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return videos;
}

// 좋아요 취소. rating=none을 보내면 즉시 좋아요 목록에서도 빠진다 (영상 자체는 그대로).
export async function unlikeVideo(token, videoId) {
  const url = new URL(`${API_BASE}/videos/rate`);
  url.searchParams.set("id", videoId);
  url.searchParams.set("rating", "none");
  const res = await fetch(url.toString(), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error(await describeApiError(res, `좋아요 취소 실패 (${videoId})`));
}

// 영상 ID들의 제목/설명/채널명 메타데이터를 가져온다 (자막 X, 이 정도면 분류엔 충분)
export async function getVideosMeta(token, videoIds) {
  const results = [];
  // videos.list는 한 번에 최대 50개 ID까지 받는다
  for (let i = 0; i < videoIds.length; i += 50) {
    const chunk = videoIds.slice(i, i + 50);
    const data = await apiFetch("/videos", token, {
      part: "snippet",
      id: chunk.join(",")
    });
    data.items.forEach((item) => {
      results.push({
        videoId: item.id,
        title: item.snippet.title,
        channelTitle: item.snippet.channelTitle,
        description: (item.snippet.description || "").slice(0, 500) // 프롬프트 길이 절약
      });
    });
  }
  return results;
}

// 카테고리 이름으로 된 재생목록이 이미 있으면 그 ID를, 없으면 새로 만들어서 ID를 반환
export async function getOrCreatePlaylistByTitle(token, title) {
  const mine = await listMyPlaylists(token);
  const found = mine.find((p) => p.title === title);
  if (found) return found.id;

  const res = await fetch(`${API_BASE}/playlists?part=snippet,status`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      snippet: { title, description: "AI 자동 분류로 생성된 재생목록" },
      status: { privacyStatus: "private" }
    })
  });
  if (!res.ok) throw new Error(await describeApiError(res, "재생목록 생성 실패"));
  const created = await res.json();
  return created.id;
}

export async function addVideoToPlaylist(token, playlistId, videoId) {
  const res = await fetch(`${API_BASE}/playlistItems?part=snippet`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      snippet: {
        playlistId,
        resourceId: { kind: "youtube#video", videoId }
      }
    })
  });
  if (!res.ok) throw new Error(await describeApiError(res, "영상 추가 실패"));
  return res.json();
}

// 소스 재생목록에서 재분류된 영상을 원본에서 제거할 때 사용 (videoId가 아니라 playlistItemId로 지정).
export async function deletePlaylistItem(token, playlistItemId) {
  const url = new URL(`${API_BASE}/playlistItems`);
  url.searchParams.set("id", playlistItemId);
  const res = await fetch(url.toString(), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error(await describeApiError(res, "재생목록 항목 삭제 실패"));
}
