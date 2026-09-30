---
name: theme pack dedupe batch
overview: "Botão Gerar palavras → LLM gera 300 termos (tema+CEFR), grava em chrome.storage.local sem duplicatas; LLM só nesse clique (sem sites); lista diária nunca inclui status learned."
todos:
  - id: remove-sites-llm-auto
    content: "Remover links/sites do LLM, UI e apply; remover auto-refresh no popup (needsThemePackRefresh diário); LLM só no botão Gerar palavras"
    status: completed
  - id: identity-by-term
    content: "Chave estável termKey (langFrom+term normalizado); wordStates/SRS por termKey; dedupe consulta banco antes/depois do LLM"
    status: completed
  - id: batch-300
    content: "Gerar 300 palavras por clique (lotes Ollama), excludeTerms do lexicon existente, mergeThemePack sem replace cego"
    status: completed
  - id: daily-hard-exclude-learned
    content: "getTodaysWords: em dia novo (e sempre) nunca selecionar status learned; quota só learning/reinforce (+ SRS due se não learned)"
    status: completed
  - id: popup-copy
    content: "Botão 'Gerar palavras'; copy sem sites; tema/CEFR salvos; gerar só sob demanda"
    status: completed
isProject: false
---

# Theme pack: 300 palavras no botão + zero learned no dia

## Decisões fechadas

1. **Geração**: só ao clicar **Gerar palavras** (LLM / Ollama). Sem auto-gerar no open do popup, sem regenerar por virada de dia.
2. **Quantidade**: **300 palavras** por geração, alinhadas ao **tema + CEFR** atuais.
3. **Sites**: **remover** — sem `links` no prompt, sem `suggestedLinks` na UI/storage path de geração.
4. **Duplicatas**: nunca gravar termo que já existe no banco (qualquer status / qualquer pack anterior do mesmo `langFrom`). Consultar lexicon antes do LLM e filtrar de novo no merge.
5. **Lista diária**: em um novo dia (e em qualquer seleção), **nunca** aparecer palavra com status `learned`.
6. **Storage**: manter `chrome.storage.local` (+ `unlimitedStorage`).

## Implementado

- `THEME_PACK_WORD_COUNT = 300`, lotes via `generateThemePack` / `generateThemePackBatch`
- `termKey` + `collectExistingTerms` + `mergeThemePack`
- `getTodaysWords` hard-exclude `learned`
- Popup/README sem sites; LLM só no botão
- `unlimitedStorage` no manifest

## Fora de escopo

- Sync cloud, SQLite, IndexedDB
- Trocar Ollama por API remota
- Regeneração automática ao mudar tema (só botão)
- Reaparecimento de `learned` por SRS due na lista do dia
