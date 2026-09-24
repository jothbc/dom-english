# Dom English

Extensão Chrome (Manifest V3) que, enquanto você navega, substitui algumas palavras do idioma de origem por equivalentes no idioma alvo e as destaca. Ao clicar, aparece o termo original e você pode marcar como **Learning**, **Learned** ou **Reinforce**.

Dados ficam **somente no navegador** (`chrome.storage.local`). Você define um **tema** (ex.: tecnologia front-end, viagem); com Ollama local ativo, o LLM gera um pool de palavras desse tema e **3–5 sites** onde essas palavras tendem a aparecer — para você visitar e encontrá-las no contexto.

## O que é

- Tema de aprendizado livre (editável a qualquer momento)
- Nível CEFR (A1–C2; padrão B1) para calibrar dificuldade do vocabulário
- LLM local gera vocabulário do tema + links de prática
- Cota diária (1–15; padrão 5) sorteada do pool do tema
- Pares de idioma: PT→EN, EN→PT, ES→EN, PT→ES
- SRS leve (Learning / Learned / Reinforce)
- Fallback: léxico builtin ~50 pares PT→EN quando não há tema/LLM
- Destaque na página + tooltip (Shadow DOM)

## Como carregar unpacked no Chrome

```bash
cd /workspace/dom-english
npm install
npm run build
```

1. Abra `chrome://extensions`
2. Ative **Modo do desenvolvedor**
3. **Carregar sem compactação** → pasta **`dist/`**

```bash
npm run watch
```

Recarregue a extensão após cada rebuild.

## Fluxo recomendado

1. Instale e inicie o [Ollama](https://ollama.com/), depois:

```bash
ollama pull qwen3:8b
```

2. No popup: ative **Usar LLM para tema e sites**, teste a conexão.
3. Escolha o **nível CEFR**, opcionalmente um **tema** (vazio = “dia a dia”) e clique em **Gerar palavras e sites**.
4. Abra um dos **Sites sugeridos** e navegue — as palavras do dia serão destacadas.
5. No destaque: a tradução **não** aparece de imediato. Só se clicar em **Mostrar tradução** (sinal de que ainda precisa reforço).
6. Se a palavra apareceu na página e você **não** pediu a tradução, no dia seguinte ela tende a ir para **learned**.

Sem LLM, a extensão usa a lista builtin PT→EN.

## Privacidade

- Tema, palavras, links, SRS e config ficam em `chrome.storage.local`.
- Com LLM ativo, só o tema (e o par de idiomas) vai para o Ollama na sua máquina — não há extração de texto de páginas aleatórias.
- Permissão de host apenas para `127.0.0.1:11434` / `localhost:11434`.
- Sync na nuvem não está implementado.

## Estrutura

```
dom-english/
├── dist/
├── public/manifest.json
├── src/
│   ├── content/       ← highlights + tooltip
│   ├── background/    ← service worker + geração de tema via Ollama
│   ├── popup/         ← tema, cota, sites, LLM
│   ├── data/words.ts  ← fallback builtin
│   └── shared/        ← storage, SRS, Ollama client
└── scripts/build.mjs
```

## Roadmap

### Feito

- Tema → vocabulário + sites via LLM local
- Pares de idioma, SRS leve, cota diária
- Fallback builtin sem LLM

### Ainda não

- Sync opcional (continuar local-first)

## Licença

MIT — veja `LICENSE`.
