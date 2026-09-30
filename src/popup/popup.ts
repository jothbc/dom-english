import {
  CEFR_LEVEL_OPTIONS,
  LANG_PAIR_OPTIONS,
  LLM_MODEL_OPTIONS,
  THEME_PACK_WORD_COUNT,
  type CefrLevel,
  type WordStatus,
} from "../shared/types.js";
import {
  getReviewStats,
  getTodaysWords,
  listLexiconForDb,
  loadStorage,
  refillTodaysWords,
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
const statusMsgEl = document.getElementById("statusMsg") as HTMLSpanElement;
const langPairEl = document.getElementById("langPair") as HTMLSelectElement;
const cefrLevelEl = document.getElementById("cefrLevel") as HTMLSelectElement;
const pairLabelEl = document.getElementById("pairLabel") as HTMLParagraphElement;
const themeInputEl = document.getElementById("themeInput") as HTMLInputElement;
const generateThemeBtn = document.getElementById(
  "generateThemeBtn"
) as HTMLButtonElement;
const llmUrlEl = document.getElementById("llmUrl") as HTMLInputElement;
const llmModelEl = document.getElementById("llmModel") as HTMLInputElement;
const modelOptionsEl = document.getElementById(
  "modelOptions"
) as HTMLDataListElement;
const testOllamaBtn = document.getElementById("testOllama") as HTMLButtonElement;
const refreshPhoneticsBtn = document.getElementById(
  "refreshPhoneticsBtn"
) as HTMLButtonElement;
const statDueEl = document.getElementById("statDue") as HTMLElement;
const statLearningEl = document.getElementById("statLearning") as HTMLElement;
const statLearnedEl = document.getElementById("statLearned") as HTMLElement;
const poolCountEl = document.getElementById("poolCount") as HTMLElement;
const refillBtn = document.getElementById("refillBtn") as HTMLButtonElement;
const voicePracticeBtn = document.getElementById(
  "voicePracticeBtn"
) as HTMLButtonElement;
const mainPanelsEl = document.getElementById("mainPanels") as HTMLElement;
const configPanelEl = document.getElementById("configPanel") as HTMLElement;
const dbPanelEl = document.getElementById("dbPanel") as HTMLElement;
const configToggleBtn = document.getElementById(
  "configToggleBtn"
) as HTMLButtonElement;
const dbToggleBtn = document.getElementById("dbToggleBtn") as HTMLButtonElement;
const configCloseBtn = document.getElementById(
  "configCloseBtn"
) as HTMLButtonElement;
const dbCloseBtn = document.getElementById("dbCloseBtn") as HTMLButtonElement;
const dbSearchEl = document.getElementById("dbSearch") as HTMLInputElement;
const dbTableBody = document.getElementById("dbTableBody") as HTMLTableSectionElement;
const dbEmptyHint = document.getElementById("dbEmptyHint") as HTMLElement;

let dbRowsCache: Array<{
  id: string;
  pt: string;
  en: string;
  status: WordStatus;
  exposed: boolean;
}> = [];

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
  onSaved: (next: WordStatus) => void | Promise<void>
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
        await onSaved(s.key);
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

function showDrawer(which: "config" | "db" | null): void {
  const showConfig = which === "config";
  const showDb = which === "db";
  configPanelEl.hidden = !showConfig;
  dbPanelEl.hidden = !showDb;
  mainPanelsEl.hidden = showConfig || showDb;
  configToggleBtn.setAttribute("aria-expanded", String(showConfig));
  dbToggleBtn.setAttribute("aria-expanded", String(showDb));
  document.body.classList.toggle("db-open", showDb);
}

async function refreshStats(): Promise<void> {
  const s = await getReviewStats();
  statDueEl.textContent = String(s.dueToday);
  statLearningEl.textContent = String(s.learning);
  statLearnedEl.textContent = String(s.learned);
  poolCountEl.textContent = String(s.themeWordCount);
}

function updateRefillButton(activeCount: number, quota: number): void {
  const need = Math.max(0, quota - activeCount);
  if (need > 0) {
    refillBtn.hidden = false;
    refillBtn.textContent = `Completar (+${need})`;
  } else {
    refillBtn.hidden = true;
  }
}

async function refreshToday(): Promise<void> {
  const words = await getTodaysWords();
  const data = await loadStorage();
  todayListEl.innerHTML = "";
  updateRefillButton(words.length, data.dailyQuota);

  if (!words.length) {
    const li = document.createElement("li");
    li.textContent =
      "Nenhuma palavra hoje — clique em Gerar palavras (configure o Ollama se precisar).";
    todayListEl.appendChild(li);
    return;
  }

  for (const w of words) {
    const li = document.createElement("li");
    li.className = "word-item";

    const top = document.createElement("div");
    top.className = "word-top";

    const left = document.createElement("div");
    left.className = "word-meta";
    const en = document.createElement("div");
    en.className = "en";
    en.textContent = w.en;
    const pt = document.createElement("div");
    pt.className = "pt";
    pt.textContent = w.pt;
    left.append(en, pt);

    const badge = document.createElement("span");
    badge.className = `badge ${w.exposed ? "seen" : "unseen"}`;
    badge.textContent = w.exposed ? "Vista" : "Não vista";
    badge.title = w.exposed
      ? "Já apareceu destacada em alguma página hoje"
      : "Ainda não foi destacada na DOM hoje";

    top.append(left, badge);

    li.append(
      top,
      makeStatusControls(w.id, w.status, async (next) => {
        if (next === "learned") {
          const result = await refillTodaysWords();
          if (result.shortfall > 0) {
            setStatus(
              `Completou +${result.added}; faltam ${result.shortfall} — gere mais palavras`
            );
          } else if (result.added > 0) {
            setStatus(`Lista recompleta (+${result.added})`);
          }
        }
        await Promise.all([refreshToday(), refreshStats()]);
        if (!dbPanelEl.hidden) await refreshDbTable();
      })
    );
    todayListEl.appendChild(li);
  }
}

function renderDbRows(filter: string): void {
  const q = filter.trim().toLowerCase();
  dbTableBody.innerHTML = "";
  const rows = q
    ? dbRowsCache.filter(
        (r) =>
          r.pt.toLowerCase().includes(q) ||
          r.en.toLowerCase().includes(q) ||
          r.status.includes(q)
      )
    : dbRowsCache;

  dbEmptyHint.hidden = dbRowsCache.length > 0;
  if (!rows.length && dbRowsCache.length > 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.textContent = "Nenhum resultado na busca.";
    td.style.color = "var(--muted)";
    tr.appendChild(td);
    dbTableBody.appendChild(tr);
    return;
  }

  for (const r of rows) {
    const tr = document.createElement("tr");

    const tdTerm = document.createElement("td");
    tdTerm.className = "term";
    tdTerm.textContent = r.pt;

    const tdEn = document.createElement("td");
    tdEn.className = "translation";
    tdEn.textContent = r.en;

    const tdStatus = document.createElement("td");
    const select = document.createElement("select");
    for (const s of STATUS_BUTTONS) {
      const opt = document.createElement("option");
      opt.value = s.key;
      opt.textContent = s.label;
      if (r.status === s.key) opt.selected = true;
      select.appendChild(opt);
    }
    select.addEventListener("change", async () => {
      const next = select.value as WordStatus;
      select.disabled = true;
      try {
        await setWordStatus(r.id, next);
        r.status = next;
        setStatus(`DB: ${r.pt} → ${next}`);
        if (next === "learned") {
          await refillTodaysWords();
        }
        await Promise.all([refreshToday(), refreshStats()]);
      } catch {
        setStatus("Erro ao atualizar status");
        select.value = r.status;
      } finally {
        select.disabled = false;
      }
    });
    tdStatus.appendChild(select);

    const tdSeen = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `badge ${r.exposed ? "seen" : "unseen"}`;
    badge.textContent = r.exposed ? "Sim" : "Não";
    tdSeen.appendChild(badge);

    tr.append(tdTerm, tdEn, tdStatus, tdSeen);
    dbTableBody.appendChild(tr);
  }
}

async function refreshDbTable(): Promise<void> {
  dbRowsCache = await listLexiconForDb();
  renderDbRows(dbSearchEl.value);
}

async function refreshAll(): Promise<void> {
  await Promise.all([refreshToday(), refreshStats()]);
  if (!dbPanelEl.hidden) await refreshDbTable();
}

async function persistLlm(): Promise<void> {
  await setLlmConfig({
    enabled: true,
    baseUrl: llmUrlEl.value.trim() || undefined,
    model: llmModelEl.value.trim() || undefined,
  });
}

async function requestThemePack(): Promise<void> {
  await persistLlm();
  await setLearningTheme(themeInputEl.value);
  setStatus(
    `Gerando ~${THEME_PACK_WORD_COUNT} palavras (pode levar alguns minutos)…`
  );
  generateThemeBtn.disabled = true;

  try {
    const res = (await chrome.runtime.sendMessage({
      type: "dom-english-generate-theme",
    })) as {
      ok: boolean;
      pairs?: number;
      skipped?: number;
      total?: number;
      generated?: number;
      error?: string;
    };

    if (!res?.ok) {
      setStatus(res?.error ?? "Falha ao gerar");
      return;
    }
    setStatus(
      `Pronto: +${res.pairs ?? 0} novas (pool: ${res.total ?? "—"}; ignoradas: ${res.skipped ?? 0})`
    );
    await refreshAll();
  } catch {
    setStatus("Falha ao falar com o service worker");
  } finally {
    generateThemeBtn.disabled = false;
  }
}

async function onRefillClick(): Promise<void> {
  refillBtn.disabled = true;
  try {
    const result = await refillTodaysWords();
    await refreshToday();
    await refreshStats();
    if (result.shortfall > 0) {
      setStatus(
        `Pool insuficiente — faltam ${result.shortfall}. Gere mais palavras.`
      );
    } else if (result.added === 0) {
      setStatus("Lista já está completa");
    } else {
      setStatus(`Completou +${result.added} (agora ${result.words.length}/${result.dailyQuota})`);
    }
  } catch {
    setStatus("Falha ao completar a lista");
  } finally {
    refillBtn.disabled = false;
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

  llmUrlEl.value = data.llmConfig.baseUrl;
  llmModelEl.value = data.llmConfig.model;

  // Ensure LLM is treated as always-on for generation
  if (!data.llmConfig.enabled) {
    await setLlmConfig({ enabled: true });
  }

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
    setStatus(`Nível ${level} — clique em Gerar palavras para aplicar`);
  });

  themeInputEl.addEventListener("change", async () => {
    await setLearningTheme(themeInputEl.value);
    setStatus("Tema salvo — clique em Gerar palavras");
  });

  generateThemeBtn.addEventListener("click", () => {
    void requestThemePack();
  });

  refillBtn.addEventListener("click", () => {
    void onRefillClick();
  });

  voicePracticeBtn.addEventListener("click", () => {
    const url = chrome.runtime.getURL("voice.html");
    void chrome.windows
      .create({
        url,
        type: "popup",
        width: 420,
        height: 720,
        focused: true,
      })
      .catch(() => {
        void chrome.tabs.create({ url });
      });
  });

  configToggleBtn.addEventListener("click", () => {
    const open = configPanelEl.hidden;
    showDrawer(open ? "config" : null);
  });

  dbToggleBtn.addEventListener("click", () => {
    const open = dbPanelEl.hidden;
    showDrawer(open ? "db" : null);
    if (open) void refreshDbTable();
  });

  configCloseBtn.addEventListener("click", () => showDrawer(null));
  dbCloseBtn.addEventListener("click", () => showDrawer(null));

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

  refreshPhoneticsBtn.addEventListener("click", async () => {
    await persistLlm();
    setStatus("Atualizando fonéticas com Ollama…");
    refreshPhoneticsBtn.disabled = true;
    testOllamaBtn.disabled = true;
    try {
      const res = (await chrome.runtime.sendMessage({
        type: "dom-english-refresh-phonetics",
      })) as {
        ok: boolean;
        updated?: number;
        total?: number;
        generated?: number;
        missing?: number;
        message?: string;
        error?: string;
      };
      if (!res?.ok) {
        setStatus(res?.error ?? "Falha ao atualizar fonéticas");
        return;
      }
      if (res.message) {
        setStatus(res.message);
      } else {
        setStatus(
          `Fonéticas: ${res.updated ?? 0}/${res.total ?? 0} atualizadas (LLM: ${res.generated ?? 0})`
        );
      }
      await refreshAll();
    } catch {
      setStatus("Falha ao falar com o service worker");
    } finally {
      refreshPhoneticsBtn.disabled = false;
      testOllamaBtn.disabled = false;
    }
  });

  dbSearchEl.addEventListener("input", () => {
    renderDbRows(dbSearchEl.value);
  });

  await refreshAll();
}

void init();
