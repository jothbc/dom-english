# Phrase chunks instead of loose words only

Status: implemented on feat/2.0.0.

## Decision

Keep the page match as a short unit. Add a separate example sentence.

- Match term: one word, or a chunk of 2–5 words (`give up`, `make sense`, `depender de`). This is what the highlighter can find on a page. The matcher already prefers longer matches.
- Example: one short sentence in the target language, stored beside the chunk. Shown in the tooltip and passed to the voice tutor. Never used as the highlighted string. Full sentences almost never appear verbatim on the web, so they must not be the match term.
- Mix on generate: concrete nouns stay single words; anything that needs company (phrasal verbs, collocations, fixed frames) becomes a chunk plus an example.
- Phonetic stays on the target chunk, not on the sentence.

## Data

- `WordPair` / `SuggestedPair`: optional `example` (target-language sentence).
- Parser: allow the example to contain punctuation. Keep rejecting sentence punctuation on `term` and `translation`. Raise the word caps (term ≤ 5, translation ≤ 6).
- Prompt: stop saying “no sentences”. Ask for the mix above, one example per item, examples that actually use the target chunk.

## Wipe

The current LLM pool was generated as loose words. On the next **Gerar palavras** after this change, replace `customWords` for the active language pair and drop SRS / status rows for those ids. Leave the builtin list (it already has a few chunks like `bom dia`).

## Surfaces

- Tooltip: show the example under the phonetic.
- Voice tutor: include the example next to the word hint so questions use the chunk in context.
- Daily list, status, and Encerrar review keep using the chunk as the item.
