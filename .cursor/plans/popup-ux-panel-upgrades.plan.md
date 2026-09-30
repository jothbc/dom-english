---
name: popup ux panel upgrades
overview: "Popup: Config Ollama, Completar cota, badge Vista, painel DB — implementado."
todos:
  - id: llm-config-panel
    content: Remover checkbox LLM; botão Config colapsável (URL/modelo/teste); gerar sem gate enabled
    status: completed
  - id: refill-complete
    content: API refillTodaysWords + botão Completar (+N) + refill ao marcar Learned
    status: completed
  - id: exposed-badge
    content: Badge Vista/Não vista em Hoje (wordsExposedToday)
    status: completed
  - id: db-table
    content: Botão DB + tabela lexicon com status editável e flag vista
    status: completed
isProject: false
---

# Popup UX (implementado)

Espelho local do plano Cursor. Não editar o arquivo original do Cursor.

Ver `src/popup/*`, `src/shared/storage.ts` (`refillTodaysWords`, `listLexiconForDb`, `exposed` em `getTodaysWords`).
