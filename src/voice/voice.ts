import { cancelSpeech, resolveSpeakLang, speakText } from "../shared/speech.js";
import { effectiveTheme, loadStorage } from "../shared/storage.js";
import type { TutorChatMessage } from "../shared/tutor.js";
import { LANG_PAIR_OPTIONS } from "../shared/types.js";

type Phase = "boot" | "idle" | "listening" | "thinking" | "speaking" | "ended";

interface RecResultList {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0?: { transcript?: string };
  }>;
}

interface RecErrorEvent {
  error?: string;
}

interface Rec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((ev: RecResultList) => void) | null;
  onerror: ((ev: RecErrorEvent) => void) | null;
  onend: (() => void) | null;
}

interface RecCtor {
  new (): Rec;
}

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

let phase: Phase = "boot";
let history: TutorChatMessage[] = [];
let langTo = "en";
let recognition: Rec | null = null;
let listenToken = 0;
let recorder: Recorder | null = null;
let speakToken = 0;
let epoch = 0;
let sttMissing = false;
let canRetryBoot = false;
let booting = false;

function recognitionCtor(): RecCtor | null {
  const w = window as Window & {
    SpeechRecognition?: RecCtor;
    webkitSpeechRecognition?: RecCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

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
  liveEl.textContent = "Pode pausar para pensar. Toque de novo para enviar.";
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

function sttErrorMessage(code: string): string {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return "Permissão do microfone negada. Permita o microfone para praticar.";
  }
  if (code === "audio-capture") {
    return "Não encontrei um microfone. Confira o dispositivo e tente de novo.";
  }
  if (code === "network") {
    return "O reconhecimento de voz do Chrome precisa de rede. Tente de novo.";
  }
  if (code === "language-not-supported") {
    return "Este idioma não está disponível no reconhecimento de voz do Chrome.";
  }
  return "Não consegui ouvir. Toque no microfone e tente de novo.";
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

interface Recorder {
  token: number;
  /** keep = still recording; send/cancel = the learner decided. */
  intent: "keep" | "send" | "cancel";
  finals: string;
  interim: string;
  error: string | null;
}

function composedUtterance(rec: Recorder): string {
  const tail = rec.interim.trim();
  const head = rec.finals.trim();
  if (head && tail) return `${head} ${tail}`;
  return head || tail;
}

function appendFinalChunk(rec: Recorder, chunk: string): void {
  const piece = chunk.trim();
  if (!piece) return;
  rec.finals = rec.finals.trim() ? `${rec.finals.trim()} ${piece}` : piece;
}

function paintRecorder(): void {
  if (!recorder || recorder.intent !== "keep") return;
  const text = composedUtterance(recorder);
  if (!text) showListenHint();
  else setLive(text);
}

function dropRecognition(): void {
  const current = recognition;
  recognition = null;
  if (!current) return;
  try {
    current.abort();
  } catch {
    /* already stopped */
  }
}

/** Abort any open recording without sending it. */
function stopRecognition(): void {
  listenToken += 1;
  recorder = null;
  dropRecognition();
}

function finishSend(): void {
  const current = recorder;
  if (!current || current.intent !== "send") return;
  const text = composedUtterance(current);
  recorder = null;
  listenToken += 1;
  dropRecognition();
  setLive("");
  if (!text) {
    setPhase("idle");
    setBanner("Não ouvi nada. Toque no microfone e tente de novo.");
    return;
  }
  setBanner("");
  void submitTurn(text);
}

function failRecording(message: string): void {
  recorder = null;
  listenToken += 1;
  dropRecognition();
  setLive("");
  setPhase("idle");
  setBanner(message);
}

function armRecognition(active: Recorder): void {
  const Ctor = recognitionCtor();
  if (!Ctor) {
    failRecording(
      "Reconhecimento de voz indisponível neste navegador. Use o Chrome."
    );
    return;
  }
  const rec = new Ctor();
  recognition = rec;
  rec.lang = resolveSpeakLang(langTo);
  // Stay open across pauses. The learner sends with a second click.
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  rec.onresult = (ev) => {
    if (!recorder || recorder.token !== active.token) return;
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const chunk = ev.results[i][0]?.transcript ?? "";
      if (ev.results[i].isFinal) appendFinalChunk(recorder, chunk);
      else interim += chunk;
    }
    recorder.interim = interim;
    if (recorder.intent === "keep") paintRecorder();
  };

  rec.onerror = (ev) => {
    if (!recorder || recorder.token !== active.token) return;
    const code = ev.error ?? "";
    if (!code || code === "aborted" || code === "no-speech") return;
    recorder.error = code;
  };

  rec.onend = () => {
    if (!recorder || recorder.token !== active.token) return;
    if (recognition === rec) recognition = null;
    if (recorder.interim.trim()) {
      appendFinalChunk(recorder, recorder.interim);
      recorder.interim = "";
    }
    if (recorder.intent === "send") {
      finishSend();
      return;
    }
    if (recorder.intent === "cancel") return;
    if (recorder.error) {
      failRecording(sttErrorMessage(recorder.error));
      return;
    }
    // Chrome ends the session on silence. Restart so a thinking pause is kept.
    paintRecorder();
    window.setTimeout(() => {
      if (!recorder || recorder.token !== active.token || recorder.intent !== "keep") {
        return;
      }
      try {
        armRecognition(recorder);
      } catch {
        failRecording("Não foi possível continuar a gravação.");
      }
    }, 200);
  };

  try {
    rec.start();
  } catch {
    window.setTimeout(() => {
      if (!recorder || recorder.token !== active.token || recorder.intent !== "keep") {
        return;
      }
      try {
        rec.start();
      } catch {
        failRecording("Não foi possível iniciar o microfone.");
      }
    }, 200);
  }
}

function startListening(): void {
  const Ctor = recognitionCtor();
  if (!Ctor || sttMissing) return;
  speakToken += 1;
  cancelSpeech();
  stopRecognition();
  const token = ++listenToken;
  const active: Recorder = {
    token,
    intent: "keep",
    finals: "",
    interim: "",
    error: null,
  };
  recorder = active;
  setBanner("");
  setPhase("listening");
  showListenHint();
  window.setTimeout(() => {
    if (!recorder || recorder.token !== token) return;
    armRecognition(active);
  }, 80);
}

function requestSend(): void {
  if (!recorder || recorder.intent !== "keep") return;
  recorder.intent = "send";
  const token = recorder.token;
  const rec = recognition;
  if (!rec) {
    finishSend();
    return;
  }
  try {
    rec.stop();
  } catch {
    finishSend();
    return;
  }
  // stop() sometimes never fires onend while continuous recognition is quiet.
  window.setTimeout(() => {
    if (recorder && recorder.intent === "send" && recorder.token === token) {
      finishSend();
    }
  }, 500);
}

function cancelRecording(): void {
  if (!recorder && phase !== "listening") return;
  if (recorder) recorder.intent = "cancel";
  stopRecognition();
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

    if (!recognitionCtor()) {
      sttMissing = true;
      setBanner(
        "Reconhecimento de voz indisponível neste navegador. Use o Chrome."
      );
      setPhase("idle");
      return;
    }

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

function endSession(): void {
  epoch += 1;
  booting = false;
  canRetryBoot = false;
  speakToken += 1;
  cancelSpeech();
  stopRecognition();
  clearConversation();
  setBanner("Sessão encerrada. Toque no microfone para falar de novo.");
  setPhase("ended");
}

micBtn.addEventListener("click", () => {
  if (sttMissing || phase === "boot" || phase === "thinking" || booting) return;
  if (canRetryBoot) {
    void boot();
    return;
  }
  if (phase === "speaking") {
    startListening();
    return;
  }
  if (phase === "listening") {
    requestSend();
    return;
  }
  startListening();
});

cancelRecBtn.addEventListener("click", () => {
  cancelRecording();
});

endBtn.addEventListener("click", () => {
  endSession();
});

void boot();
