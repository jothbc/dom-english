---
name: tooltip pronunciation phonetic
overview: "Tooltip do highlight ganha botão de som (TTS da palavra alvo) e fonética informal gerada pelo LLM no pack, escrita para falantes do idioma de origem do par (ex. PT→EN: uncle → âncou)."
todos:
  - id: types-phonetic
    content: "Campo phonetic em WordPair/SuggestedPair; persistir no mergeThemePack"
    status: completed
  - id: llm-phonetic
    content: "Prompt/parse: phonetic informal no alfabeto do langFrom (sem IPA)"
    status: completed
  - id: tooltip-speak
    content: "UI tooltip: icon som + fonética; speechSynthesis na langTo"
    status: completed
isProject: false
---

# Pronúncia no tooltip (TTS + fonética informal)

## Implementado

1. Palavra falada = termo alvo (`en` / `langTo`) via `speechSynthesis`.
2. Fonética informal para falantes de `langFrom` (sem IPA), gerada no pack LLM.
3. Tooltip: ícone de som + fonética ao lado, visíveis sem revelar a tradução.
4. Builtins sem fonética: só o botão de som.
