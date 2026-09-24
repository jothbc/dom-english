import {
  CEFR_LEVEL_OPTIONS,
  LANG_PAIR_OPTIONS,
  LLM_MODEL_OPTIONS,
  type CefrLevel,
  type WordStatus,
} from "../shared/types.js";
import {
  getReviewStats,
  getTodaysWords,
  loadStorage,
  needsThemePackRefresh,
  setActiveLangPair,
  setDailyQuota,
  setLearningTheme,
  setLlmConfig,
  setProficiencyLevel,
  setWordStatus,
} from "../shared/storage.js";

const quotaEl = document.getElementById("quota") as HTMLInputElement;
const quotaValueEl = document.getElementById("quotaValue") as HTMLOutputElement;
const todayListEl = document.getElementById("todayList") as HTMLUListElement;
const linksListEl = document.getElementById("linksList") as HTMLUListElement;
const statusMsgEl = document.getElementById("statusMsg") as HTMLSpanElement;
const langPairEl = document.getElementById("langPair") as HTMLSelectElement;
const cefrLevelEl = document.getElementById("cefrLevel") as HTMLSelectElement;
const pairLabelEl = document.getElementById("pairLabel") as HTMLParagraphElement;
const themeInputEl = document.getElementById("themeInput") as HTMLInputElement;
const generateThemeBtn = document.getElementById(
  "generateThemeBtn"
) as HTMLButtonElement;
const llmEnabledEl = document.getElementById("llmEnabled") as HTMLInputElement;
const llmUrlEl = document.getElementById("llmUrl") as HTMLInputElement;
const llmModelEl = document.getElementById("llmModel") as HTMLInputElement;
const modelOptionsEl = document.getElementById(
  "modelOptions"
) as HTMLDataListElement;
const testOllamaBtn = document.getElementById("testOllama") as HTMLButtonElement;
const statDueEl = document.getElementById("statDue") as HTMLElement;
const statLearningEl = document.getElementById("statLearning") as HTMLElement;
const statLearnedEl = document.getElementById("statLearned") as HTMLElement;

function setStatus(msg: string): void {
  statusMsgEl.textContent = msg;
}

function pairLabel(from: string, to: string): string {
  const opt = LANG_PAIR_OPTIONS.find((o) => o.from === from && o.to === to);
  return opt
    ? `${opt.label} no navegador`
    : `${from.toUpperCase()} → ${to.toUpperCase()}`;
}

const STATUS_BUTTONS: Array<{ key: WordStatus; label: string }> = [
  { key: "learning", label: "Learning" },
  { key: "learned", label: "Learned" },
  { key: "reinforce", label: "Reinforce" },
];

function makeStatusControls(
  wordId: string,
  current: WordStatus,
  onSaved: () => void | Promise<void>
): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "status-row";

  for (const s of STATUS_BUTTONS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `status-btn${current === s.key ? ` active-${s.key}` : ""}`;
    btn.textContent = s.label;
    btn.title = `Marcar como ${s.label}`;
    btn.addEventListener("click", async () => {
      row.querySelectorAll("button").forEach((b) => {
        b.setAttribute("disabled", "true");
      });
      try {
        await setWordStatus(wordId, s.key);
        setStatus(`Salvo: ${s.label}`);
        await onSaved();
      } catch (err) {
        console.warn("[Dom English] setWordStatus failed", err);
        setStatus("Erro ao salvar status");
        row.querySelectorAll("button").forEach((b) => {
          b.removeAttribute("disabled");
        });
      }
    });
    row.appendChild(btn);
  }
  return row;
}

async function refreshStats(): Promise<void> {
  const s = await getReviewStats();
  statDueEl.textContent = String(s.dueToday);
  statLearningEl.textContent = String(s.learning);
  statLearnedEl.textContent = String(s.learned);
}

async function refreshToday(): Promise<void> {
  const words = await getTodaysWords();
  todayListEl.innerHTML = "";
  if (!words.length) {
    const li = document.createElement("li");
    li.textContent =
      "Nenhuma palavra hoje — ative o LLM e gere (tema vazio = dia a dia).";
    todayListEl.appendChild(li);
    return;
  }
  for (const w of words) {
    const li = document.createElement("li");
    li.className = "word-item";

    const left = document.createElement("div");
    left.className = "word-meta";
    const en = document.createElement("div");
    en.className = "en";
    en.textContent = w.en;
    const pt = document.createElement("div");
    pt.className = "pt";
    pt.textContent = w.pt;
    left.append(en, pt);

    li.append(
      left,
      makeStatusControls(w.id, w.status, async () => {
        await Promise.all([refreshToday(), refreshStats()]);
      })
    );
    todayListEl.appendChild(li);
  }
}

async function refreshLinks(): Promise<void> {
  const data = await loadStorage();
  linksListEl.innerHTML = "";
  if (!data.suggestedLinks.length) {
    const li = document.createElement("li");
    li.textContent = "Nenhum site sugerido ainda.";
    linksListEl.appendChild(li);
    return;
  }
  for (const link of data.suggestedLinks) {
    const li = document.createElement("li");
    li.className = "link-item";
    const a = document.createElement("a");
    a.href = link.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = link.title;
    li.appendChild(a);
    if (link.reason) {
      const reason = document.createElement("div");
      reason.className = "pt";
      reason.textContent = link.reason;
      li.appendChild(reason);
    }
    linksListEl.appendChild(li);
  }
}

async function refreshAll(): Promise<void> {
  await Promise.all([refreshToday(), refreshLinks(), refreshStats()]);
}

async function persistLlm(): Promise<void> {
  await setLlmConfig({
    enabled: llmEnabledEl.checked,
    baseUrl: llmUrlEl.value.trim() || undefined,
    model: llmModelEl.value.trim() || undefined,
  });
}

async function requestThemePack(force: boolean): Promise<void> {
  await persistLlm();
  if (!llmEnabledEl.checked) {
    setStatus("Ative o LLM local para gerar o tema");
    return;
  }

  // Empty theme → everyday default ("dia a dia")
  await setLearningTheme(themeInputEl.value);
  setStatus(force ? "Gerando com Ollama…" : "Atualizando palavras do dia…");
  generateThemeBtn.disabled = true;

  try {
    const res = (await chrome.runtime.sendMessage({
      type: "dom-english-generate-theme",
      force,
    })) as {
      ok: boolean;
      skipped?: boolean;
      pairs?: number;
      error?: string;
    };

    if (!res?.ok) {
      setStatus(res?.error ?? "Falha ao gerar");
      return;
    }
    if (res.skipped) {
      setStatus("Palavras do dia já atualizadas");
    } else {
      setStatus(`Pronto: ${res.pairs ?? 0} palavras + sites`);
    }
    await refreshAll();
  } catch {
    setStatus("Falha ao falar com o service worker");
  } finally {
    generateThemeBtn.disabled = false;
  }
}

async function init(): Promise<void> {
  for (const opt of LANG_PAIR_OPTIONS) {
    const o = document.createElement("option");
    o.value = opt.id;
    o.textContent = opt.label;
    o.dataset.from = opt.from;
    o.dataset.to = opt.to;
    langPairEl.appendChild(o);
  }

  for (const opt of CEFR_LEVEL_OPTIONS) {
    const o = document.createElement("option");
    o.value = opt.id;
    o.textContent = opt.label;
    cefrLevelEl.appendChild(o);
  }

  for (const m of LLM_MODEL_OPTIONS) {
    const o = document.createElement("option");
    o.value = m;
    modelOptionsEl.appendChild(o);
  }

  const data = await loadStorage();
  quotaEl.value = String(data.dailyQuota);
  quotaValueEl.value = String(data.dailyQuota);
  themeInputEl.value = data.learningTheme;
  cefrLevelEl.value = data.proficiencyLevel;

  const match = LANG_PAIR_OPTIONS.find(
    (o) =>
      o.from === data.activeLangPair.from && o.to === data.activeLangPair.to
  );
  langPairEl.value = match?.id ?? "pt-en";
  pairLabelEl.textContent = pairLabel(
    data.activeLangPair.from,
    data.activeLangPair.to
  );

  llmEnabledEl.checked = data.llmConfig.enabled;
  llmUrlEl.value = data.llmConfig.baseUrl;
  llmModelEl.value = data.llmConfig.model;

  quotaEl.addEventListener("input", () => {
    quotaValueEl.value = quotaEl.value;
  });

  quotaEl.addEventListener("change", async () => {
    const n = Number(quotaEl.value);
    await setDailyQuota(n);
    const storage = await loadStorage();
    if (storage.wordsShownToday.length !== n) {
      await chrome.storage.local.set({
        wordsShownToday: storage.wordsShownToday.slice(0, n),
      });
      if (storage.wordsShownToday.length < n) {
        await chrome.storage.local.set({ wordsShownToday: [] });
      }
    }
    setStatus(`Cota salva: ${n}/dia`);
    await refreshAll();
  });

  langPairEl.addEventListener("change", async () => {
    const selected = langPairEl.selectedOptions[0];
    const from = selected.dataset.from ?? "pt";
    const to = selected.dataset.to ?? "en";
    await setActiveLangPair({ from, to });
    pairLabelEl.textContent = pairLabel(from, to);
    setStatus(`Idioma: ${from.toUpperCase()} → ${to.toUpperCase()}`);
    await refreshAll();
  });

  cefrLevelEl.addEventListener("change", async () => {
    const level = cefrLevelEl.value as CefrLevel;
    await setProficiencyLevel(level);
    setStatus(`Nível ${level} — gere de novo para aplicar`);
  });

  themeInputEl.addEventListener("change", async () => {
    await setLearningTheme(themeInputEl.value);
    setStatus("Tema salvo — gere palavras e sites");
  });

  generateThemeBtn.addEventListener("click", () => {
    void requestThemePack(true);
  });

  llmEnabledEl.addEventListener("change", async () => {
    await persistLlm();
    setStatus(llmEnabledEl.checked ? "LLM ativado" : "LLM desativado");
  });

  llmUrlEl.addEventListener("change", async () => {
    await persistLlm();
    setStatus("URL Ollama salva");
  });

  llmModelEl.addEventListener("change", async () => {
    await persistLlm();
    setStatus(`Modelo: ${llmModelEl.value}`);
  });

  testOllamaBtn.addEventListener("click", async () => {
    await persistLlm();
    setStatus("Testando…");
    testOllamaBtn.disabled = true;
    try {
      const res = (await chrome.runtime.sendMessage({
        type: "dom-english-test-ollama",
      })) as { ok: boolean; models?: string[]; error?: string };
      if (res?.ok) {
        setStatus(
          `OK — ${(res.models ?? []).slice(0, 4).join(", ") || "conectado"}`
        );
      } else {
        setStatus(res?.error ?? "Falha na conexão");
      }
    } catch {
      setStatus("Falha ao falar com o service worker");
    } finally {
      testOllamaBtn.disabled = false;
    }
  });

  await refreshAll();

  const latest = await loadStorage();
  if (needsThemePackRefresh(latest)) {
    void requestThemePack(false);
  }
}

void init();
