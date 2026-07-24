import {
  getAuthToken,
  listMyPlaylists,
  listPlaylistItems,
  listLikedVideos,
  unlikeVideo,
  getVideosMeta,
  getOrCreatePlaylistByTitle,
  addVideoToPlaylist,
  deletePlaylistItem
} from "../lib/youtubeApi.js";
import { classifyVideo } from "../lib/geminiApi.js";
import {
  getSettings,
  getCategories,
  setCategories,
  getEffectiveCategories,
  getSourcePlaylists,
  getPendingItems,
  setPendingItems,
  getProcessedVideoIds,
  addProcessedVideoIds
} from "../lib/storage.js";

// 툴바 아이콘 클릭 -> 사이드패널 열기
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// MV3 서비스워커는 오래 실행되면 도중에 강제 종료될 수 있다. 한 번의 SYNC_VIDEOS 호출에서
// 처리하는 영상 수를 제한해서, 서비스워커가 죽어 응답을 못 보내는 사고("message channel
// closed" 오류)를 피한다. 남은 영상은 사용자가 버튼을 다시 눌러 이어서 처리한다.
const MAX_VIDEOS_PER_SYNC = 20;

// 사이드패널/옵션 페이지에서 오는 메시지 처리
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message).then(sendResponse).catch((err) => {
    console.error(err);
    sendResponse({ ok: false, error: err.message });
  });
  return true; // 비동기 응답을 위해 true 반환
});

async function handleMessage(message) {
  switch (message.type) {
    case "LIST_PLAYLISTS": {
      const token = await getAuthToken({ interactive: true });
      const playlists = await listMyPlaylists(token);
      return { ok: true, playlists };
    }

    case "SYNC_VIDEOS":
      return await syncVideos();

    case "CONFIRM_ASSIGNMENTS":
      return await confirmAssignments(message.items);

    case "GET_PENDING_ITEMS": {
      const pendingItems = await getPendingItems();
      return { ok: true, pendingItems };
    }

    default:
      throw new Error(`알 수 없는 메시지 타입: ${message.type}`);
  }
}

// 1) 소스(좋아요한 영상 + 옵션에서 고른 기존 재생목록들)에서 아직 처리 안 한 영상 찾기
// 2) 제목/설명만으로 Gemini에게 요약+카테고리 분류 요청 (카테고리 목록 = 카테고리 재생목록 제목 + 수동 폴백)
// 3) 결과를 pendingItems로 저장 (아직 실제 재생목록엔 반영 안 함 - 사용자 확인 대기)
async function syncVideos() {
  const settings = await getSettings();
  if (!settings.geminiApiKey) throw new Error("옵션 페이지에서 Gemini API 키를 먼저 입력하세요.");

  const sourcePlaylists = await getSourcePlaylists();
  if (!settings.useLikedVideos && sourcePlaylists.length === 0) {
    throw new Error("옵션 페이지에서 소스(좋아요한 영상 또는 재생목록)를 하나 이상 선택하세요.");
  }

  const categories = await getEffectiveCategories();
  if (categories.length === 0) {
    throw new Error("옵션 페이지에서 카테고리로 쓸 재생목록을 하나 이상 선택하거나 카테고리를 직접 입력하세요.");
  }

  const token = await getAuthToken({ interactive: true });
  const processed = await getProcessedVideoIds();

  // videoId -> 원본 재생목록 정보 (재분류 후 원본에서 이동시키기 위해 필요)
  const originByVideoId = new Map();
  const playlistVideoIds = [];
  for (const playlist of sourcePlaylists) {
    const items = await listPlaylistItems(token, playlist.id);
    for (const item of items) {
      if (!originByVideoId.has(item.videoId)) {
        originByVideoId.set(item.videoId, {
          originPlaylistId: playlist.id,
          originPlaylistItemId: item.playlistItemId
        });
      }
      if (!playlistVideoIds.includes(item.videoId)) playlistVideoIds.push(item.videoId);
    }
  }

  const newPlaylistVideoIds = playlistVideoIds.filter((id) => !processed.has(id));
  const playlistVideos = newPlaylistVideoIds.length
    ? await getVideosMeta(token, newPlaylistVideoIds)
    : [];

  let likedVideos = [];
  if (settings.useLikedVideos) {
    likedVideos = await listLikedVideos(token);
  }
  // 재생목록에도 동시에 들어있는 좋아요 영상은 재생목록 쪽(이동 가능한 쪽)으로만 처리
  const newLikedVideos = likedVideos.filter(
    (v) => !processed.has(v.videoId) && !originByVideoId.has(v.videoId)
  );

  const allCandidates = [
    ...playlistVideos.map((v) => ({ ...v, origin: originByVideoId.get(v.videoId) })),
    ...newLikedVideos.map((v) => ({ ...v, origin: null }))
  ];

  if (allCandidates.length === 0) {
    return { ok: true, added: 0, message: "새로 처리할 영상이 없습니다." };
  }

  // 서비스워커가 도중에 종료돼도 응답 실패/유실이 없도록 한 번에 처리할 개수를 제한한다.
  const candidates = allCandidates.slice(0, MAX_VIDEOS_PER_SYNC);
  const remaining = allCandidates.length - candidates.length;

  const manualCategories = await getCategories();
  let succeededCount = 0;

  for (const video of candidates) {
    try {
      const result = await classifyVideo(settings.geminiApiKey, video, categories);

      // 서비스워커가 다음 영상 처리 중 종료되더라도 이 영상까지의 결과는 남도록 매번 즉시 저장한다.
      const pendingItems = await getPendingItems();
      pendingItems.push({
        videoId: video.videoId,
        title: video.title,
        channelTitle: video.channelTitle,
        summary: result.summary,
        suggestedCategory: result.category,
        category: result.category, // 사용자가 나중에 사이드패널에서 수정 가능
        originPlaylistId: video.origin?.originPlaylistId || null,
        originPlaylistItemId: video.origin?.originPlaylistItemId || null
      });
      await setPendingItems(pendingItems);
      await addProcessedVideoIds([video.videoId]);

      if (result.isNewCategory && !manualCategories.includes(result.category)) {
        manualCategories.push(result.category);
        await setCategories(manualCategories);
      }
      succeededCount++;
    } catch (err) {
      // 분류 실패한 영상은 processedVideoIds에 넣지 않는다 -> 다음 동기화 때 재시도됨
      console.error(`영상 ${video.videoId} 분류 실패:`, err);
    }
    // 무료 티어 분당 요청 제한(RPM)을 넘지 않도록 살짝 텀을 둔다
    await sleep(1500);
  }

  const message =
    remaining > 0
      ? `${succeededCount}개 영상을 분류했습니다. 아직 ${remaining}개가 더 남아있어요 — "새 영상 불러와서 분류하기"를 다시 눌러 이어서 처리하세요.`
      : undefined;

  return { ok: true, added: succeededCount, message };
}

// 사용자가 사이드패널에서 최종 확정한 목록을 받아 실제 유튜브 재생목록에 반영
// - 기존 재생목록에서 온 영상: 새 카테고리 재생목록에 추가 + 원본 재생목록에서 삭제 (이동)
// - 좋아요한 영상에서 온 영상: 새 카테고리 재생목록에 추가, autoUnlike 설정이 켜져 있으면 좋아요 취소
async function confirmAssignments(items) {
  const token = await getAuthToken({ interactive: true });
  const settings = await getSettings();
  const playlistIdCache = new Map();

  for (const item of items) {
    let destPlaylistId = playlistIdCache.get(item.category);
    if (!destPlaylistId) {
      destPlaylistId = await getOrCreatePlaylistByTitle(token, item.category);
      playlistIdCache.set(item.category, destPlaylistId);
    }

    if (item.originPlaylistId) {
      if (item.originPlaylistId !== destPlaylistId) {
        await addVideoToPlaylist(token, destPlaylistId, item.videoId);
        await deletePlaylistItem(token, item.originPlaylistItemId);
      }
      // 원본과 목적지가 같으면 이미 그 재생목록에 있으므로 아무 것도 하지 않는다
    } else {
      await addVideoToPlaylist(token, destPlaylistId, item.videoId);
      if (settings.autoUnlike) {
        await unlikeVideo(token, item.videoId);
      }
    }
  }

  // 확정된 항목은 대기 목록에서 제거
  const remaining = (await getPendingItems()).filter(
    (p) => !items.some((i) => i.videoId === p.videoId)
  );
  await setPendingItems(remaining);

  return { ok: true, confirmed: items.length };
}
