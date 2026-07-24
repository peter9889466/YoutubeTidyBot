// chrome.storage.local을 다루는 아주 얇은 래퍼.
// 저장하는 값들:
//   settings: { geminiApiKey, useLikedVideos, autoUnlike }
//   sourcePlaylists: {id, title}[]   -- 소스로 쓸(=영상을 가져와 재분류할) 기존 재생목록들
//   categoryPlaylists: {id, title}[] -- 카테고리로 쓸 재생목록들 (제목이 곧 카테고리명)
//   categories: string[]             -- 재생목록 없이 사용자가 직접 추가한 폴백 카테고리
//   pendingItems: PendingItem[]      -- AI가 분류했지만 아직 사용자가 확정 안 한 영상들
//   processedVideoIds: string[]      -- 이미 한 번 처리한 영상 (중복 처리 방지)
//
// PendingItem = {
//   videoId, title, channelTitle,
//   summary,               // AI가 만든 한 줄 요약
//   suggestedCategory,     // AI가 제안한 카테고리
//   category,              // 사용자가 최종 확정/수정한 카테고리 (초기값 = suggestedCategory)
//   originPlaylistId,      // 소스 재생목록에서 온 경우 그 재생목록 ID, 좋아요 영상이면 null
//   originPlaylistItemId   // 위 재생목록 안에서의 항목 ID (삭제/이동에 필요), 좋아요 영상이면 null
// }

const DEFAULTS = {
  settings: {
    geminiApiKey: "",
    useLikedVideos: true,
    autoUnlike: false
  },
  categories: [],
  sourcePlaylists: [],
  categoryPlaylists: [],
  pendingItems: [],
  processedVideoIds: []
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULTS.settings, ...(settings || {}) };
}

export async function setSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

// 재생목록 없이 사용자가 직접 추가한 폴백 카테고리
export async function getCategories() {
  const { categories } = await chrome.storage.local.get("categories");
  return categories || DEFAULTS.categories;
}

export async function setCategories(categories) {
  await chrome.storage.local.set({ categories });
}

export async function getSourcePlaylists() {
  const { sourcePlaylists } = await chrome.storage.local.get("sourcePlaylists");
  return sourcePlaylists || DEFAULTS.sourcePlaylists;
}

export async function setSourcePlaylists(sourcePlaylists) {
  await chrome.storage.local.set({ sourcePlaylists });
}

export async function getCategoryPlaylists() {
  const { categoryPlaylists } = await chrome.storage.local.get("categoryPlaylists");
  return categoryPlaylists || DEFAULTS.categoryPlaylists;
}

export async function setCategoryPlaylists(categoryPlaylists) {
  await chrome.storage.local.set({ categoryPlaylists });
}

// 실제 분류에 쓰는 카테고리 목록 = 카테고리 재생목록 제목 + 수동 폴백 카테고리 (중복 제거)
export async function getEffectiveCategories() {
  const categoryPlaylists = await getCategoryPlaylists();
  const manual = await getCategories();
  return Array.from(new Set([...categoryPlaylists.map((p) => p.title), ...manual]));
}

export async function getPendingItems() {
  const { pendingItems } = await chrome.storage.local.get("pendingItems");
  return pendingItems || [];
}

export async function setPendingItems(pendingItems) {
  await chrome.storage.local.set({ pendingItems });
}

export async function getProcessedVideoIds() {
  const { processedVideoIds } = await chrome.storage.local.get("processedVideoIds");
  return new Set(processedVideoIds || []);
}

export async function addProcessedVideoIds(videoIds) {
  const existing = await getProcessedVideoIds();
  videoIds.forEach((id) => existing.add(id));
  await chrome.storage.local.set({ processedVideoIds: Array.from(existing) });
}
