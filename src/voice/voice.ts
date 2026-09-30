import { cancelSpeech, speakText } from "../shared/speech.js";
import {
  effectiveTheme,
  getLexicon,
  loadStorage,
  setWordStatus,
} from "../shared/storage.js";
import {
  textMentionsPhrase,
  type TutorChatMessage,
} from "../shared/tutor.js";
import { LANG_PAIR_OPTIONS, type WordStatus } from "../shared/types.js";
import { audioBlobToWav } from "../shared/wav.js";

type Phase = "boot" | "idle" | "listening" | "thinking" | "speaking" | "ended";

interface TutorResponse {
  ok?: boolean;
  reply?: string;
  history?: TutorChatMessage[];
  langTo?: string;
  error?: string;
}

const appEl = document.getElementById("app") as HTMLElement;
const metaEl = document.getElementById("meta") as HTMLParagraphElement;
const phaseLabelEl = document.getElementById("phaseLabel") as HTMLParagraphElement;
const bannerEl = document.getElementById("banner") as HTMLParagraphElement;
const transcriptEl = document.getElementById("transcript") as HTMLOListElement;
const liveEl = document.getElementById("live") as HTMLParagraphElement;
const endBtn = document.getElementById("endBtn") as HTMLButtonElement;
const cancelRecBtn = document.getElementById("cancelRecBtn") as HTMLButtonElement;
const micBtn = document.getElementById("micBtn") as HTMLButtonElement;

const PHASE_LABEL: Record<Phase, string> = {
  boot: "Conectando…",
  idle: "Pronto",
  listening: "Gravando",
  thinking: "Pensando",
  speaking: "Falando",
  ended: "Encerrada",
};

const WHISPER_HOST = "com.domenglish.whisper";
const WHISPER_PORT = 8178;

let phase: Phase = "boot";
let history: TutorChatMessage[] = [];
let langTo = "en";
let listenToken = 0;
let take: Take | null = null;
let speakToken = 0;
let epoch = 0;
let sttMissing = false;
let canRetryBoot = false;
let booting = false;
let whisperPort: chrome.runtime.Port | null = null;
let whisperReady = false;
let sessionClosed = false;

function setPhase(next: Phase): void {
  phase = next;
  appEl.dataset.phase = next;
  phaseLabelEl.textContent = PHASE_LABEL[next];
  const listening = next === "listening";
  const speaking = next === "speaking";
  micBtn.setAttribute("aria-pressed", listening ? "true" : "false");
  if (canRetryBoot) {
    micBtn.setAttribute("aria-label", "Tentar novamente");
  } else if (listening) {
    micBtn.setAttribute("aria-label", "Enviar gravação");
  } else if (speaking) {
    micBtn.setAttribute("aria-label", "Interromper e falar");
  } else {
    micBtn.setAttribute("aria-label", "Falar");
  }
  micBtn.disabled =
    sttMissing || next === "boot" || next === "thinking" || booting;
  cancelRecBtn.hidden = next !== "listening";
  if (next === "listening" && !liveEl.textContent) {
    showListenHint();
  }
}

function setBanner(message: string): void {
  if (!message) {
    bannerEl.hidden = true;
    bannerEl.textContent = "";
    return;
  }
  bannerEl.hidden = false;
  bannerEl.textContent = message;
}

function setLive(text: string): void {
  liveEl.classList.remove("is-hint");
  if (!text) {
    liveEl.hidden = true;
    liveEl.textContent = "";
    return;
  }
  liveEl.hidden = false;
  liveEl.textContent = text;
}

function showListenHint(): void {
  liveEl.hidden = false;
  liveEl.classList.add("is-hint");
  liveEl.textContent = "Gravando aqui. Pode pausar. Toque de novo para enviar.";
}

function appendTurn(role: "user" | "assistant", text: string): void {
  const li = document.createElement("li");
  li.className = `turn ${role}`;
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = role === "user" ? "Você" : "Tutor";
  const body = document.createElement("p");
  body.textContent = text;
  li.append(who, body);
  if (role === "assistant") {
    appendTranslationControls(li, text);
  }
  transcriptEl.appendChild(li);
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

/** On-demand gloss of a tutor line. Hidden until the learner asks for it. */
function appendTranslationControls(li: HTMLElement, source: string): void {
  const translation = document.createElement("p");
  translation.className = "translation";
  translation.hidden = true;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "reveal";
  button.textContent = "Mostrar tradução";
  button.setAttribute("aria-expanded", "false");

  let cached: string | null = null;
  let open = false;

  function show(text: string): void {
    translation.textContent = text;
    translation.hidden = false;
    open = true;
    button.textContent = "Esconder tradução";
    button.setAttribute("aria-expanded", "true");
  }

  function hide(): void {
    translation.hidden = true;
    open = false;
    button.textContent = "Mostrar tradução";
    button.setAttribute("aria-expanded", "false");
  }

  button.addEventListener("click", () => {
    if (open) {
      hide();
      return;
    }
    if (cached) {
      show(cached);
      return;
    }
    button.disabled = true;
    button.textContent = "Traduzindo…";
    void (async () => {
      try {
        const res = (await chrome.runtime.sendMessage({
          type: "dom-english-voice-translate",
          text: source,
        })) as { ok?: boolean; translation?: string; error?: string };
        if (!res?.ok || !res.translation) {
          button.textContent = "Tentar de novo";
          translation.textContent =
            res?.error ?? "Não foi possível traduzir agora.";
          translation.hidden = false;
          return;
        }
        cached = res.translation;
        show(cached);
      } catch {
        button.textContent = "Tentar de novo";
        translation.textContent = "Falha ao falar com o service worker";
        translation.hidden = false;
      } finally {
        button.disabled = false;
      }
    })();
  });

  li.append(translation, button);
}

function clearConversation(): void {
  history = [];
  transcriptEl.innerHTML = "";
  setLive("");
}

function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Permissão do microfone negada. Permita o microfone para praticar.";
  }
  if (name === "NotFoundError" || name === "NotReadableError") {
    return "Não encontrei um microfone. Confira o dispositivo e tente de novo.";
  }
  return "Não foi possível iniciar o microfone.";
}

function speakAssistant(text: string): void {
  const token = ++speakToken;
  setPhase("speaking");
  const started = speakText(text, langTo, {
    onEnd: () => {
      if (token !== speakToken) return;
      if (phase === "speaking") setPhase("idle");
    },
    onError: (code) => {
      if (token !== speakToken) return;
      if (code === "interrupted" || code === "canceled" || code === "cancelled") {
        return;
      }
      if (phase === "speaking") setPhase("idle");
    },
  });
  if (!started && token === speakToken) {
    setPhase("idle");
    setBanner("Áudio não disponível neste navegador.");
  }
}

interface Take {
  token: number;
  /** keep = still recording; send/cancel = the learner decided. */
  intent: "keep" | "send" | "cancel";
  chunks: Blob[];
  recorder: MediaRecorder;
  stream: MediaStream;
}

function whisperLanguage(code: string): string {
  const short = code.toLowerCase().slice(0, 2);
  if (short === "pt" || short === "es" || short === "en") return short;
  return "en";
}

function whisperPrompt(): string {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "assistant") {
      return history[i].content.replace(/\s+/g, " ").trim().slice(0, 200);
    }
  }
  return "";
}

function stopWhisperHost(): void {
  try {
    whisperPort?.disconnect();
  } catch {
    /* already closed */
  }
  whisperPort = null;
  whisperReady = false;
}

function startWhisperHost(): Promise<void> {
  stopWhisperHost();
  return new Promise((resolve, reject) => {
    let port: chrome.runtime.Port;
    try {
      port = chrome.runtime.connectNative(WHISPER_HOST);
    } catch (err) {
      reject(err instanceof Error ? err : new Error("Falha ao falar com o Whisper"));
      return;
    }
    whisperPort = port;
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      fn();
    };
    port.onMessage.addListener((msg: { ok?: boolean; error?: string }) => {
      finish(() => {
        if (msg?.ok) {
          whisperReady = true;
          resolve();
          return;
        }
        reject(new Error(msg?.error || "Falha ao iniciar o Whisper"));
      });
    });
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message;
      if (whisperPort === port) whisperPort = null;
      whisperReady = false;
      if (settled && phase !== "boot" && phase !== "ended") {
        sttMissing = true;
        setBanner("O Whisper parou. Feche a janela e abra a prática de novo.");
        return;
      }
      finish(() => {
        reject(
          new Error(
            reason ||
              `O Chrome não encontrou o programa do Whisper. ${hostInstallHint()}`
          )
        );
      });
    });
    port.postMessage({ cmd: "start" });
  });
}

function hostInstallHint(): string {
  const id = chrome.runtime.id;
  return `Para ligar o Whisper a esta janela, rode uma vez no projeto: npm run install-whisper-host -- -ExtensionId ${id}`;
}

function releaseTake(active: Take): void {
  active.stream.getTracks().forEach((track) => track.stop());
  if (take === active) take = null;
}

async function transcribeTake(active: Take): Promise<void> {
  const gen = epoch;
  setLive("");
  setPhase("thinking");
  phaseLabelEl.textContent = "Transcrevendo…";
  try {
    const clip = new Blob(active.chunks, {
      type: active.recorder.mimeType || "audio/webm",
    });
    if (clip.size < 800) {
      if (gen !== epoch) return;
      setPhase("idle");
      setBanner("Não ouvi nada. Toque no microfone e tente de novo.");
      return;
    }
    const wav = await audioBlobToWav(clip);
    if (gen !== epoch) return;
    const body = new FormData();
    body.append("file", wav, "speech.wav");
    body.append("language", whisperLanguage(langTo));
    body.append("response_format", "json");
    body.append("temperature", "0");
    const prompt = whisperPrompt();
    if (prompt) body.append("prompt", prompt);
    const res = await fetch(`http://127.0.0.1:${WHISPER_PORT}/inference`, {
      method: "POST",
      body,
    });
    if (gen !== epoch) return;
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      setPhase("idle");
      setBanner(detail.trim().slice(0, 180) || `Whisper HTTP ${res.status}`);
      return;
    }
    const data = (await res.json()) as { text?: string; error?: string };
    const text = (data.text ?? "").trim();
    if (!text) {
      setPhase("idle");
      setBanner(data.error || "Não ouvi nada. Toque no microfone e tente de novo.");
      return;
    }
    setBanner("");
    await submitTurn(text);
  } catch {
    if (gen !== epoch) return;
    setPhase("idle");
    setBanner("Não consegui transcrever com o Whisper.");
  }
}

function stopActiveTake(intent: "send" | "cancel"): void {
  const active = take;
  if (!active) return;
  active.intent = intent;
  if (active.recorder.state === "inactive") {
    releaseTake(active);
    if (intent === "send") void transcribeTake(active);
    return;
  }
  active.recorder.stop();
}

async function startListening(): Promise<void> {
  if (!whisperReady || sttMissing) return;
  if (sessionClosed) {
    sessionClosed = false;
    history = [];
    transcriptEl.innerHTML = "";
  }
  const token = ++listenToken;
  speakToken += 1;
  cancelSpeech();
  stopActiveTake("cancel");
  setBanner("");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    if (token !== listenToken) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";
    const recorder = new MediaRecorder(stream, { mimeType });
    const active: Take = {
      token,
      intent: "keep",
      chunks: [],
      recorder,
      stream,
    };
    recorder.addEventListener("dataavailable", (ev) => {
      if (ev.data.size > 0) active.chunks.push(ev.data);
    });
    recorder.addEventListener("stop", () => {
      const intent = active.intent;
      releaseTake(active);
      if (intent === "send" && active.token === listenToken) {
        void transcribeTake(active);
      }
    });
    recorder.addEventListener("error", () => {
      if (active.token !== listenToken) return;
      releaseTake(active);
      setPhase("idle");
      setBanner("A gravação falhou. Toque no microfone e tente de novo.");
    });
    take = active;
    recorder.start();
    setPhase("listening");
    showListenHint();
  } catch (err) {
    if (token !== listenToken) return;
    setPhase("idle");
    setBanner(micErrorMessage(err));
  }
}

function requestSend(): void {
  if (!take || take.intent !== "keep") return;
  setPhase("thinking");
  phaseLabelEl.textContent = "Transcrevendo…";
  stopActiveTake("send");
}

function cancelRecording(): void {
  if (!take && phase !== "listening") return;
  listenToken += 1;
  stopActiveTake("cancel");
  setLive("");
  setBanner("");
  setPhase("idle");
}

async function submitTurn(text: string): Promise<void> {
  const gen = epoch;
  appendTurn("user", text);
  setPhase("thinking");
  try {
    const res = (await chrome.runtime.sendMessage({
      type: "dom-english-voice-turn",
      history,
      userText: text,
    })) as TutorResponse;
    if (gen !== epoch) return;
    if (!res?.ok || !res.reply) {
      setPhase("idle");
      setBanner(res?.error ?? "Falha ao falar com o tutor");
      return;
    }
    if (Array.isArray(res.history)) history = res.history;
    if (res.langTo) langTo = res.langTo;
    appendTurn("assistant", res.reply);
    speakAssistant(res.reply);
  } catch {
    if (gen !== epoch) return;
    setPhase("idle");
    setBanner("Falha ao falar com o service worker");
  }
}

async function boot(): Promise<void> {
  if (booting) return;
  booting = true;
  canRetryBoot = false;
  const gen = ++epoch;
  clearConversation();
  setBanner("");
  setPhase("boot");

  try {
    const data = await loadStorage();
    if (gen !== epoch) return;
    langTo = data.activeLangPair.to;
    const pair = LANG_PAIR_OPTIONS.find(
      (o) =>
        o.from === data.activeLangPair.from && o.to === data.activeLangPair.to
    );
    const pairLabel = pair
      ? pair.label
      : `${data.activeLangPair.from.toUpperCase()} → ${data.activeLangPair.to.toUpperCase()}`;
    metaEl.textContent = `${pairLabel} · ${data.proficiencyLevel} · ${effectiveTheme(data.learningTheme)}`;

    phaseLabelEl.textContent = "Iniciando o Whisper…";
    try {
      await startWhisperHost();
    } catch (err) {
      if (gen !== epoch) return;
      canRetryBoot = true;
      const message = err instanceof Error ? err.message : "Falha ao iniciar o Whisper";
      const missingHost = /native messaging host|programa do Whisper/i.test(message);
      setBanner(
        missingHost && !message.includes("ExtensionId")
          ? `${message} ${hostInstallHint()}`
          : message
      );
      setPhase("idle");
      return;
    }
    if (gen !== epoch) return;

    const test = (await chrome.runtime.sendMessage({
      type: "dom-english-test-ollama",
    })) as { ok?: boolean; error?: string };
    if (gen !== epoch) return;
    if (!test?.ok) {
      canRetryBoot = true;
      setBanner(test?.error ?? "Ollama offline? Inicie-o e confira a URL.");
      setPhase("idle");
      return;
    }

    phaseLabelEl.textContent = "Preparando o tutor…";
    const greeted = (await chrome.runtime.sendMessage({
      type: "dom-english-voice-bootstrap",
    })) as TutorResponse;
    if (gen !== epoch) return;
    if (!greeted?.ok || !greeted.reply) {
      canRetryBoot = true;
      setBanner(greeted?.error ?? "Não foi possível iniciar o tutor.");
      setPhase("idle");
      return;
    }
    if (greeted.langTo) langTo = greeted.langTo;
    history = Array.isArray(greeted.history)
      ? greeted.history
      : [{ role: "assistant", content: greeted.reply }];
    appendTurn("assistant", greeted.reply);
    speakAssistant(greeted.reply);
  } catch {
    if (gen !== epoch) return;
    canRetryBoot = true;
    setBanner("Falha ao falar com o service worker");
    setPhase("idle");
  } finally {
    if (gen === epoch) booting = false;
    if (gen === epoch && phase !== "boot") setPhase(phase);
  }
}

async function showSessionReview(session: TutorChatMessage[]): Promise<void> {
  setBanner("Olhando as palavras que você usou…");
  const blob = session.map((message) => message.content).join("\n");
  const [lexicon, data, review] = await Promise.all([
    getLexicon(),
    loadStorage(),
    chrome.runtime
      .sendMessage({
        type: "dom-english-voice-review",
        history: session,
      })
      .catch(() => ({ learnedIds: [] as string[] })),
  ]);
  const suggested = new Set(
    Array.isArray(review?.learnedIds) ? review.learnedIds : []
  );
  const hits = lexicon.filter(
    (word) =>
      textMentionsPhrase(blob, word.en) || textMentionsPhrase(blob, word.pt)
  );
  const suggestedCount = hits.filter(
    (word) =>
      suggested.has(word.id) &&
      (data.wordStates[word.id] ?? word.status) === "learning"
  ).length;

  const card = document.createElement("li");
  card.className = "turn review-card";
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = "Palavras desta conversa";
  const note = document.createElement("p");
  note.textContent = !hits.length
    ? "Nenhuma palavra do banco apareceu. O próximo microfone começa uma conversa nova."
    : suggestedCount
      ? "As que você mesmo usou estão marcadas como “parece learned”. Toque para guardar. O próximo microfone começa uma conversa nova."
      : "Marque as que você quer guardar. O próximo microfone começa uma conversa nova.";
  card.append(who, note);

  for (const word of hits) {
    let status: WordStatus = data.wordStates[word.id] ?? word.status;
    const usedByLearner = suggested.has(word.id) && status === "learning";
    const row = document.createElement("div");
    row.className = "review-word";
    const text = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = `${word.pt} → ${word.en}`;
    text.appendChild(label);
    if (usedByLearner) {
      const hint = document.createElement("span");
      hint.className = "review-used";
      hint.textContent = "Você usou — parece learned";
      text.appendChild(hint);
    }

    const actions = document.createElement("div");
    actions.className = "review-actions";
    const choices: Array<{ key: WordStatus; label: string }> = [
      { key: "learned", label: "Learned" },
      { key: "reinforce", label: "Reinforce" },
    ];
    const buttons = new Map<WordStatus, HTMLButtonElement>();
    const paint = (): void => {
      for (const [key, button] of buttons) {
        button.classList.toggle("active", key === status);
      }
    };
    for (const choice of choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = choice.label;
      button.addEventListener("click", () => {
        const next = choice.key;
        button.disabled = true;
        void setWordStatus(word.id, next)
          .then(() => {
            status = next;
            paint();
          })
          .catch(() => {
            setBanner("Erro ao salvar status");
          })
          .finally(() => {
            button.disabled = false;
          });
      });
      if (usedByLearner && choice.key === "learned") {
        button.classList.add("suggested");
      }
      buttons.set(choice.key, button);
      actions.appendChild(button);
    }
    paint();
    row.append(text, actions);
    card.appendChild(row);
  }

  transcriptEl.appendChild(card);
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
  setBanner("");
}

async function endSession(): Promise<void> {
  if (sessionClosed) return;
  sessionClosed = true;
  const snapshot = history.slice();
  epoch += 1;
  booting = false;
  canRetryBoot = false;
  speakToken += 1;
  cancelSpeech();
  listenToken += 1;
  stopActiveTake("cancel");
  history = [];
  setLive("");
  setBanner("");
  setPhase("ended");
  try {
    await showSessionReview(snapshot);
  } catch {
    setBanner("Sessão encerrada. Não deu para listar as palavras.");
  }
}

micBtn.addEventListener("click", () => {
  if (sttMissing || phase === "boot" || phase === "thinking" || booting) return;
  if (canRetryBoot) {
    void boot();
    return;
  }
  if (phase === "speaking") {
    void startListening();
    return;
  }
  if (phase === "listening") {
    requestSend();
    return;
  }
  void startListening();
});

cancelRecBtn.addEventListener("click", () => {
  cancelRecording();
});

endBtn.addEventListener("click", () => {
  void endSession();
});

window.addEventListener("pagehide", () => {
  listenToken += 1;
  stopActiveTake("cancel");
  stopWhisperHost();
});

void boot();
