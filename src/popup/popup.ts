import { getTodaysWords, loadStorage, setDailyQuota } from "../shared/storage.js";

const quotaEl = document.getElementById("quota") as HTMLInputElement;
const quotaValueEl = document.getElementById("quotaValue") as HTMLOutputElement;
const todayListEl = document.getElementById("todayList") as HTMLUListElement;
const statusMsgEl = document.getElementById("statusMsg") as HTMLSpanElement;

async function refreshList(): Promise<void> {
  const words = await getTodaysWords();
  todayListEl.innerHTML = "";
  if (!words.length) {
    const li = document.createElement("li");
    li.textContent = "Nenhuma palavra hoje.";
    todayListEl.appendChild(li);
    return;
  }
  for (const w of words) {
    const li = document.createElement("li");
    const left = document.createElement("div");
    const en = document.createElement("div");
    en.className = "en";
    en.textContent = w.en;
    const pt = document.createElement("div");
    pt.className = "pt";
    pt.textContent = w.pt;
    left.append(en, pt);

    const badge = document.createElement("span");
    badge.className = `badge ${w.status}`;
    badge.textContent = w.status;

    li.append(left, badge);
    todayListEl.appendChild(li);
  }
}

async function init(): Promise<void> {
  const data = await loadStorage();
  quotaEl.value = String(data.dailyQuota);
  quotaValueEl.value = String(data.dailyQuota);

  quotaEl.addEventListener("input", () => {
    quotaValueEl.value = quotaEl.value;
  });

  quotaEl.addEventListener("change", async () => {
    const n = Number(quotaEl.value);
    await setDailyQuota(n);
    // Reset today's selection length by clearing wordsShownToday for new quota
    // getTodaysWords will trim/extend on next call
    const storage = await loadStorage();
    if (storage.wordsShownToday.length !== n) {
      // Truncate or leave; getTodaysWords handles both
      await chrome.storage.local.set({
        wordsShownToday: storage.wordsShownToday.slice(0, n),
      });
      // If we need more, clear so picker refills
      if (storage.wordsShownToday.length < n) {
        await chrome.storage.local.set({ wordsShownToday: [] });
      }
    }
    statusMsgEl.textContent = `Cota salva: ${n}/dia`;
    await refreshList();
  });

  await refreshList();
}

void init();
