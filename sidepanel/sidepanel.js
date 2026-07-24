import { getEffectiveCategories } from "../lib/storage.js";

const itemListEl = document.getElementById("itemList");
const statusMsgEl = document.getElementById("statusMsg");
const syncBtn = document.getElementById("syncBtn");
const confirmBtn = document.getElementById("confirmBtn");

const checkedVideoIds = new Set();
let currentItems = [];
let currentCategories = [];

function send(message) {
  return chrome.runtime.sendMessage(message);
}

async function loadCategories() {
  currentCategories = await getEffectiveCategories();
}

async function loadPendingItems() {
  const res = await send({ type: "GET_PENDING_ITEMS" });
  currentItems = res.pendingItems || [];
  render();
}

function render() {
  itemListEl.innerHTML = "";
  if (currentItems.length === 0) {
    itemListEl.innerHTML = `<li style="color:#888;font-size:13px;">검토 대기 중인 영상이 없습니다. "새 영상 불러와서 분류하기"를 눌러보세요.</li>`;
  }

  currentItems.forEach((item) => {
    const li = document.createElement("li");
    li.className = "item";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = checkedVideoIds.has(item.videoId);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) checkedVideoIds.add(item.videoId);
      else checkedVideoIds.delete(item.videoId);
      confirmBtn.disabled = checkedVideoIds.size === 0;
    });

    const info = document.createElement("div");
    info.className = "info";

    const titleEl = document.createElement("p");
    titleEl.className = "title";
    titleEl.title = item.title;
    titleEl.textContent = item.title;

    const summaryEl = document.createElement("p");
    summaryEl.className = "summary";
    summaryEl.textContent = item.summary || "";

    info.appendChild(titleEl);
    info.appendChild(summaryEl);

    if (item.originPlaylistId) {
      const originEl = document.createElement("p");
      originEl.className = "origin-hint";
      originEl.textContent = "※ 확정 시 원본 재생목록에서 삭제되고 아래 카테고리로 이동합니다.";
      info.appendChild(originEl);
    }

    const select = document.createElement("select");
    const categories = Array.from(new Set([...currentCategories, item.category]));
    categories.forEach((cat) => {
      const opt = document.createElement("option");
      opt.value = cat;
      opt.textContent = cat;
      if (cat === item.category) opt.selected = true;
      select.appendChild(opt);
    });
    select.addEventListener("change", () => {
      item.category = select.value;
    });

    li.appendChild(checkbox);
    li.appendChild(info);
    li.appendChild(select);
    itemListEl.appendChild(li);
  });
}

syncBtn.addEventListener("click", async () => {
  syncBtn.disabled = true;
  statusMsg("영상을 불러와 AI로 분류하는 중... (영상 수에 따라 시간이 걸릴 수 있어요)");
  try {
    const res = await send({ type: "SYNC_VIDEOS" });
    if (!res.ok) throw new Error(res.error);
    statusMsg(res.message || `${res.added}개 영상을 새로 분류했습니다.`);
    await loadCategories();
    await loadPendingItems();
  } catch (err) {
    statusMsg(`오류: ${err.message}`);
  } finally {
    syncBtn.disabled = false;
  }
});

confirmBtn.addEventListener("click", async () => {
  const selected = currentItems.filter((i) => checkedVideoIds.has(i.videoId));
  if (selected.length === 0) return;
  confirmBtn.disabled = true;
  statusMsg("선택한 영상을 실제 재생목록에 반영하는 중...");
  try {
    const res = await send({ type: "CONFIRM_ASSIGNMENTS", items: selected });
    if (!res.ok) throw new Error(res.error);
    statusMsg(`${res.confirmed}개 영상을 재생목록에 반영했습니다.`);
    checkedVideoIds.clear();
    await loadPendingItems();
  } catch (err) {
    statusMsg(`오류: ${err.message}`);
  } finally {
    confirmBtn.disabled = checkedVideoIds.size === 0;
  }
});

function statusMsg(text) {
  statusMsgEl.textContent = text;
}

(async function init() {
  await loadCategories();
  await loadPendingItems();
})();
