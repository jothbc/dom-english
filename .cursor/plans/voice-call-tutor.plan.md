---
name: voice-call-tutor
overview: "Adicionar prática por voz turn-based no Dom English: STT via Web Speech API, tutor via Ollama local, TTS via speechSynthesis — UI persistente em página da extensão (não no popup), amarrada ao tema/CEFR/palavras do dia."
todos:
  - id: shared-speech
    content: Extract speakText helper to src/shared/speech.ts; wire tooltip to it
    status: completed
  - id: ollama-tutor
    content: Add chatTutorTurn (text chat) in ollama.ts + SW voice-turn/bootstrap messages
    status: completed
  - id: voice-page
    content: "Build voice.html/ts/css: STT loop, transcript, states, barge-in cancel TTS"
    status: completed
  - id: popup-entry
    content: Add Praticar por voz button; open extension voice page
    status: completed
  - id: build-manifest
    content: Bundle voice assets in build.mjs; bump version if needed
    status: completed
  - id: readme
    content: Document voice practice + Chrome STT privacy note
    status: completed
isProject: false
---

# Voice call tutor (local-first)

## Decisões fechadas

- **Produto:** tutor de conversação no idioma alvo, não chat genérico.
- **Stack:** Web Speech API (STT) + Ollama `/api/chat` (já no SW) + `speechSynthesis` (TTS, mesmo padrão do tooltip).
- **Modo:** turn-based (falar → processar → ouvir), não duplex estilo Advanced Voice.
- **UI:** página dedicada `voice.html` aberta em janela/tab da extensão — o popup do Chrome fecha ao perder foco e é inadequado para mic contínuo.
- **Privacidade:** LLM e storage continuam locais; STT do Chrome tipicamente vai aos servidores Google (trade-off aceito na v1). Documentar no README.

## Arquitetura

```mermaid
sequenceDiagram
  participant User
  participant VoicePage as voice.html
  participant SW as service_worker
  participant Ollama
  participant TTS as speechSynthesis

  User->>VoicePage: hold/tap mic
  VoicePage->>VoicePage: SpeechRecognition
  VoicePage->>SW: dom-english-voice-turn
  SW->>Ollama: POST /api/chat stream false
  Ollama-->>SW: assistant text
  SW-->>VoicePage: reply + updated history
  VoicePage->>TTS: speak in langTo
  TTS-->>User: audio
```

Contexto do tutor (montado no SW a cada turno ou no início da sessão): `activeLangPair`, `proficiencyLevel`, `learningTheme`, lista de `getTodaysWords()` (term/translation), instrução para falar no idioma alvo, frases curtas, e estimular uso das palavras do dia.

## Arquivos principais

- Novo: [`src/voice/voice.html`](src/voice/voice.html), [`src/voice/voice.ts`](src/voice/voice.ts), [`src/voice/voice.css`](src/voice/voice.css) — UI de chamada (estado idle / listening / thinking / speaking, transcript, botão mic, Encerrar).
- Novo: [`src/shared/speech.ts`](src/shared/speech.ts) — extrair `speakText(text, lang)` reutilizável (hoje em [`src/content/tooltip.ts`](src/content/tooltip.ts) ~L151–164); voice e tooltip usam o mesmo helper.
- Novo: [`src/shared/tutor.ts`](src/shared/tutor.ts) — system prompt, cap de histórico (~12) e sanitização das mensagens.
- Estender: [`src/shared/ollama.ts`](src/shared/ollama.ts) — `chatTutorTurn({ config, system, messages })` com `stream: false`, `think: false`, resposta texto livre (não JSON).
- Estender: [`src/background/service-worker.ts`](src/background/service-worker.ts) — mensagem `dom-english-voice-turn` (histórico + texto do user → reply) e `dom-english-voice-bootstrap` (saudação inicial do tutor).
- Estender: [`src/popup/popup.html`](src/popup/popup.html) + [`src/popup/popup.ts`](src/popup/popup.ts) — botão **Praticar por voz** → `chrome.windows.create` / `chrome.tabs.create` para `voice.html`.
- Estender: [`scripts/build.mjs`](scripts/build.mjs) — bundle/copy de `voice.html` + `voice.js` + CSS para `dist/`.
- Manifest: [`public/manifest.json`](public/manifest.json) — página de extensão, sem novas host_permissions e sem permissão `microphone`.

## Fluxo da sessão

1. Usuário clica **Praticar por voz** no popup → abre `voice.html`.
2. Página carrega storage (pair/theme/CEFR), testa Ollama e pede bootstrap ao SW → tutor cumprimenta em `langTo` via TTS.
3. Usuário toca mic → `webkitSpeechRecognition` com `lang` = BCP-47 de `langTo` (prática no idioma alvo).
4. Resultado → SW → Ollama com histórico curto (cap ~12 mensagens) + system prompt do tutor.
5. Resposta → transcript + TTS; mic liberado de novo.
6. Encerrar limpa histórico em memória (não persistir conversas na v1).

## Prompt do tutor (essência)

- Papel: parceiro de conversa paciente para learner CEFR X no tema Y.
- Falar quase só em `langTo`; correções breves; 1–2 frases por turno.
- Preferir/introduzir as palavras do dia quando natural.
- Não inventar URLs; não sair do modo prática.

## UX mínima

- Estados visuais claros: Idle / Ouvindo / Pensando / Falando.
- Botão mic grande; durante “Falando”, novo toque cancela TTS e volta a ouvir (barge-in simples).
- Transcript scrollável (user + assistant).
- Se Ollama offline ou SpeechRecognition indisponível: mensagem amigável (mesmo tom do popup).
- Gate: LLM precisa estar configurado/alcançável (reusa `testOllamaConnection` no open).

## Fora da v1

- Duplex contínuo / OpenAI Realtime / Whisper local / vozes neurais.
- Persistência de histórico, SRS automático a partir da conversa, overlay na página web.
- Sync cloud.

## Docs / verificação

- README: seção voz + nota de privacidade do STT Chrome.
- Smoke manual: abrir voice page → bootstrap TTS → falar uma frase → reply Ollama → TTS; Encerrar; popup ainda funciona.
