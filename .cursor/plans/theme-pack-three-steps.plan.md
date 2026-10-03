# Theme pack in three LLM steps

Status: done.

## Why

One call that returns term, translation, example, and phonetic makes a long JSON. The phonetic rules in that call are weaker than **Atualizar fonéticas**, so pronunciation comes out wrong or missing. After the model is loaded, the next calls are cheaper than one huge reply.

## Steps on Gerar palavras

1. 100 new source/target pairs only. Existing terms for this language are listed first and filtered again on save.
2. One short target-language example sentence per pair. The sentence must contain the translation chunk.
3. Informal phonetics via the same generator as **Atualizar fonéticas** (batches of 20, same prompt).

Words are kept even if a later step returns nothing. The popup shows which step is running.
