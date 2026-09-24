# Dom English

Extensão Chrome (Manifest V3) que, enquanto você navega — especialmente em páginas em português — substitui algumas palavras por equivalentes em inglês e as destaca. Ao clicar, aparece a tradução em português e você pode marcar como **Learning**, **Learned** ou **Reinforce**.

Dados ficam **somente no navegador** (`chrome.storage.local`). Sem servidor e sem LLM na v1.

## O que é

- Lista stub de ~50 pares PT → EN
- Cota diária configurável (1–15 palavras/dia; padrão 5)
- Destaque visual acessível (fundo suave + sublinhado)
- Tooltip com Shadow DOM para evitar conflito de CSS da página
- Persistência local de status e rotação diária

## Como carregar unpacked no Chrome

1. Instale dependências e gere o build:

```bash
cd /workspace/dom-english
npm install
npm run build
```

2. Abra `chrome://extensions`
3. Ative **Modo do desenvolvedor** (canto superior direito)
4. Clique em **Carregar sem compactação** / **Load unpacked**
5. Selecione a pasta **`dist/`** (caminho absoluto típico: `/workspace/dom-english/dist`)

> A pasta a carregar é sempre **`dist/`** — é ela que contém o `manifest.json` válido da extensão.

Para desenvolvimento contínuo:

```bash
npm run watch
```

Depois de cada rebuild, use **Recarregar** na extensão em `chrome://extensions`.

## Como testar

1. Com a extensão carregada, abra uma página em português (ex.: artigo da Wikipédia em PT, notícia, blog).
2. Procure palavras destacadas em amarelo (ex.: *page*, *website*, *learn*, *today* no lugar de página/site/aprender/hoje).
3. Clique no destaque: o popover mostra o português original e botões Learning | Learned | Reinforce.
4. Abra o popup da extensão (ícone na barra) e ajuste **Palavras por dia** (1–15). Recarregue a página para ver o efeito da nova cota no dia seguinte ou após limpar a seleção do dia.

**Dica:** se a página tiver poucas palavras da lista do dia, abra outra página ou aumente a cota no popup e recarregue (a lista do dia é preenchida sob demanda).

## Estrutura

```
dom-english/
├── dist/                 ← Load unpacked AQUI (após npm run build)
├── public/manifest.json
├── icons/
├── src/
│   ├── content/          ← content script + tooltip
│   ├── background/       ← service worker
│   ├── popup/            ← UI de configuração
│   ├── data/words.ts     ← lexicon stub
│   └── shared/           ← storage + tipos
├── scripts/build.mjs
└── package.json
```

## Privacidade

- Nenhum dado é enviado a servidores.
- Estados das palavras, cota diária e histórico do dia ficam em `chrome.storage.local`.
- Sem analytics e sem LLM na v1.

## Roadmap

### v2
- Temas livres / listas personalizadas (importar CSV)
- Mais idiomas além de PT→EN
- Estatísticas simples de revisão (SRS leve)

### v3
- Sugestões contextuais com LLM local (ex.: [Ollama](https://ollama.com/))
- Extração de vocabulário da página atual
- Sync opcional (ainda preferindo local-first)

## Licença

MIT — veja `LICENSE`.
