import {
  getSettings,
  setSettings,
  getCategories,
  setCategories,
  getSourcePlaylists,
  setSourcePlaylists,
  getCategoryPlaylists,
  setCategoryPlaylists
} from "../lib/storage.js";

const apiKeyEl = document.getElementById("apiKey");
const useLikedVideosEl = document.getElementById("useLikedVideos");
const autoUnlikeEl = document.getElementById("autoUnlike");
const loadPlaylistsBtn = document.getElementById("loadPlaylistsBtn");
const sourcePlaylistListEl = document.getElementById("sourcePlaylistList");
const categoryPlaylistListEl = document.getElementById("categoryPlaylistList");
const categoriesEl = document.getElementById("categories");
const saveBtn = document.getElementById("saveBtn");
const statusMsgEl = document.getElementById("statusMsg");

let allPlaylists = []; // [{id, title}] 마지막으로 불러온 전체 재생목록

// 재생목록 체크박스 목록을 그린다.
// checkedIds가 null이면 모두 체크(카테고리 기본값), Set이면 그 안에 있는 id만 체크.
function renderPlaylistChecklist(container, playlists, checkedIds) {
  container.innerHTML = "";
  if (playlists.length === 0) {
    container.innerHTML = `<li class="empty-hint">재생목록이 없습니다.</li>`;
    return;
  }
  playlists.forEach((p) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    label.className = "checkbox-row";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.id = p.id;
    checkbox.dataset.title = p.title;
    checkbox.checked = checkedIds ? checkedIds.has(p.id) : true;

    label.appendChild(checkbox);
    label.appendChild(document.createTextNode(p.title));
    li.appendChild(label);
    container.appendChild(li);
  });
}

function collectChecked(container) {
  return Array.from(container.querySelectorAll("input[type=checkbox]:checked")).map((cb) => ({
    id: cb.dataset.id,
    title: cb.dataset.title
  }));
}

async function loadCurrentSettings() {
  const settings = await getSettings();
  const categories = await getCategories();
  const sourcePlaylists = await getSourcePlaylists();
  const categoryPlaylists = await getCategoryPlaylists();

  apiKeyEl.value = settings.geminiApiKey || "";
  useLikedVideosEl.checked = settings.useLikedVideos;
  autoUnlikeEl.checked = settings.autoUnlike;
  categoriesEl.value = categories.join(", ");

  // 재생목록을 아직 안 불러왔어도, 저장해둔 선택 목록은 바로 체크리스트로 보여준다.
  if (sourcePlaylists.length) {
    renderPlaylistChecklist(sourcePlaylistListEl, sourcePlaylists, new Set(sourcePlaylists.map((p) => p.id)));
  }
  if (categoryPlaylists.length) {
    renderPlaylistChecklist(categoryPlaylistListEl, categoryPlaylists, new Set(categoryPlaylists.map((p) => p.id)));
  }
}

loadPlaylistsBtn.addEventListener("click", async () => {
  loadPlaylistsBtn.disabled = true;
  statusMsg("유튜브 계정 인증 중... (팝업이 뜨면 로그인/동의해주세요)");
  try {
    const res = await chrome.runtime.sendMessage({ type: "LIST_PLAYLISTS" });
    if (!res.ok) throw new Error(res.error);
    allPlaylists = res.playlists;

    const savedSourceIds = new Set((await getSourcePlaylists()).map((p) => p.id));
    const savedCategoryPlaylists = await getCategoryPlaylists();
    const savedCategoryIds = new Set(savedCategoryPlaylists.map((p) => p.id));

    renderPlaylistChecklist(sourcePlaylistListEl, allPlaylists, savedSourceIds);
    // 카테고리는 저장된 선택이 하나도 없으면(첫 설정) 기본 전체 체크
    renderPlaylistChecklist(categoryPlaylistListEl, allPlaylists, savedCategoryIds.size ? savedCategoryIds : null);

    statusMsg("재생목록을 불러왔습니다. 소스/카테고리로 쓸 재생목록을 체크하세요.");
  } catch (err) {
    statusMsg(`오류: ${err.message}`);
  } finally {
    loadPlaylistsBtn.disabled = false;
  }
});

saveBtn.addEventListener("click", async () => {
  const geminiApiKey = apiKeyEl.value.trim();
  const useLikedVideos = useLikedVideosEl.checked;
  const autoUnlike = autoUnlikeEl.checked;
  const categories = categoriesEl.value
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

  await setSettings({ geminiApiKey, useLikedVideos, autoUnlike });
  await setSourcePlaylists(collectChecked(sourcePlaylistListEl));
  await setCategoryPlaylists(collectChecked(categoryPlaylistListEl));
  await setCategories(categories);

  statusMsg("저장되었습니다.");
});

function statusMsg(text) {
  statusMsgEl.textContent = text;
}

loadCurrentSettings();
