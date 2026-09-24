---
name: v2 v3 evolution
overview: Entregar v2 completo (listas CSV, pares de idioma, SRS leve) e v3 MVP (extração de vocabulário da página via Ollama com qwen3:8b), mantendo local-first e sem sync.
todos:
  - id: schema-storage
    content: Extend types + storage migration; unified lexicon (builtin + customWords)
    status: in_progress
  - id: srs
    content: Light SRS state + wire tooltip statuses into scheduling + daily ranking
    status: pending
  - id: popup-v2
    content: "Popup: lang pair, CSV import/export, custom list CRUD, SRS counts"
    status: pending
  - id: ollama-sw
    content: Ollama client in SW, host_permissions, llmConfig + connection test
    status: pending
  - id: page-extract
    content: Page text extract + accept-suggestions UI into customWords
    status: pending
  - id: docs-version
    content: README Ollama/CSV/SRS notes, version bump, manual smoke checklist
    status: pending
isProject: false
---

# Dom English v2 + v3 MVP

## Decisões fechadas

- Escopo: **v2 completo + v3 MVP**; sync fica fora (só nota no README).
- LLM padrão: **`qwen3:8b`** em `http://127.0.0.1:11434` (selecionável no popup; lista inclui `llama3.1:8b` / `qwen3-fast` se o usuário quiser).
- Chamadas Ollama só no **service worker** (evita CORS da página).
- Thinking desligado nas requests (`think: false` / instrução `/no_think`) + resposta **JSON estrito**.

## Arquitetura alvo

```mermaid
flowchart LR
  page[ContentScript] -->|"extract text sample"| sw[ServiceWorker]
  popup[Popup] -->|"import CSV / LLM settings"| storage[chrome.storage.local]
  sw -->|"POST /api/chat"| ollama[Ollama qwen3:8b]
  ollama -->|JSON pairs| sw
  sw -->|"suggestions"| page
  page -->|"accept pairs"| storage
  storage --> picker[getTodaysWords + SRS]
  picker --> page
```

## v2 — dados e UI

### Schema ([`src/shared/types.ts`](src/shared/types.ts))

Estender `WordPair` e `StorageData`:

- `WordPair`: `id`, `source` (`builtin` | `user` | `llm`), `langFrom` / `langTo` (default `pt` / `en`), `term` / `translation` (aliases dos atuais `pt` / `en` mantidos para compat), `status`, `tags?`.
- Storage novo:
  - `customWords: WordPair[]`
  - `activeLangPair: { from: string; to: string }` (default `pt`→`en`)
  - `srsByWordId: Record<string, { ease; intervalDays; dueDayKey; reps; lapses; lastReviewedAt }>`
  - `llmConfig: { enabled; baseUrl; model }` (defaults: off, `http://127.0.0.1:11434`, `qwen3:8b`)

Migrar `onInstalled` / `loadStorage` para seedar chaves ausentes sem apagar v1.

### Léxico unificado ([`src/shared/storage.ts`](src/shared/storage.ts), [`src/data/words.ts`](src/data/words.ts))

- `getLexicon()` = builtin `WORD_LIST` + `customWords` (IDs únicos; custom prevalece se colidir).
- `getTodaysWords()` passa a usar o léxico unificado e **prioriza due SRS** → `reinforce` → `learning` → `learned`.

### SRS leve

- Mapear botões do tooltip: **Learning** → intervalo curto (1d), **Reinforce** → 0–1d / ease↓, **Learned** → 3–7d / ease↑ (SM-2 simplificado, sem alarmes).
- Atualizar `srsByWordId` em `setWordStatus`.
- Popup: bloco “Revisão” com contagem due hoje / learned / learning (sem dashboard carregado).

### Listas / CSV / idiomas

Popup ([`src/popup/`](src/popup/)):

- Seletor de par de idiomas (MVP: `pt→en`, `en→pt`, `es→en`, `pt→es` — schema aberto para strings).
- Import CSV (`term,translation` ou `pt,en`); export da lista custom.
- Lista editável: adicionar/remover pares user; builtin permanece read-only.
- Filtrar seleção do dia pelo `activeLangPair`.

Content matcher ([`src/content/content.ts`](src/content/content.ts)): continua regex por `term` (campo PT/source do par ativo).

## v3 — Ollama MVP

### Manifest ([`public/manifest.json`](public/manifest.json))

- Versão `2.0.0` (entrega conjunta; README marca features v2/v3).
- `host_permissions`: `http://127.0.0.1:11434/*`, `http://localhost:11434/*`.
- Manter `storage`; sem `nativeMessaging`.

### Cliente LLM ([`src/shared/ollama.ts`](src/shared/ollama.ts) + SW)

- `POST {baseUrl}/api/chat` com `format: "json"`, `stream: false`, `model` de `llmConfig`, `options: { temperature: 0.2 }`, `think: false`.
- Prompt: extrair até N (ex. 8) pares `term`/`translation` do trecho da página no par de idiomas ativo; só vocabulário útil para aprendizado; sem frases longas.
- Timeout ~45s; erros amigáveis (“Ollama offline?”).

### Fluxo na página

1. Content: botão flutuante discreto ou ação no tooltip “Sugerir da página” (só se `llmConfig.enabled`).
2. Extrai texto visível (~2–4k chars), pula `script/style/nav` já filtrados.
3. Mensagem `extract-vocab` → SW → Ollama → `SuggestedPair[]`.
4. UI de aceite (Shadow DOM): checkbox por par → “Adicionar à minha lista” → `customWords` com `source: "llm"`.
5. Popup: toggle LLM, URL, modelo, botão “Testar conexão” (`/api/tags`).

Sync opcional: **não implementar**; README marca como futuro.

## Build / docs

- [`scripts/build.mjs`](scripts/build.mjs): incluir novo módulo no bundle do SW (esbuild já resolve imports).
- [`README.md`](README.md): instalar Ollama, `ollama pull qwen3:8b`, permissions localhost, CSV format, SRS, o que ficou de fora (sync).
- Comentários em inglês (regra do projeto).

## Ordem de implementação

1. Tipos + storage migration + léxico unificado
2. SRS + ranking do dia
3. Popup: idiomas, CSV import/export, lista custom, stats SRS
4. Ollama client + host_permissions + mensagem SW
5. Extração na página + UI de aceite
6. README + bump versão + smoke manual

## Teste manual

- Importar CSV → palavras aparecem no dia / na página
- Status Learning/Learned/Reinforce altera due SRS e prioridade no dia seguinte
- Com Ollama up: extrair → aceitar → highlights nas visitas seguintes
- Com Ollama down: erro claro, extensão v2 continua funcionando
