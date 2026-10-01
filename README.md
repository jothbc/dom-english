# Dom English

Extensão Chrome (Manifest V3) que, enquanto você navega, substitui algumas palavras do idioma de origem por equivalentes no idioma alvo e as destaca. Ao clicar, aparece o termo original e você pode marcar como **Learning**, **Learned** ou **Reinforce**.

Dados ficam **somente no navegador** (`chrome.storage.local`). Você define um **tema** e um **nível CEFR**; com Ollama local ativo, o botão **Gerar palavras** pede ao LLM um pool (~300 itens) desse tema: palavras soltas e expressões curtas, cada uma com uma frase de exemplo no idioma alvo. A frase aparece no tooltip e na prática por voz; na página o destaque continua sendo o chunk curto. A cota diária sorteia desse pool e **nunca** inclui palavras com status Learned. A primeira geração depois desta atualização substitui o pool antigo do idioma ativo. Depois disso, termos já gravados não são gerados de novo.

No tooltip do destaque: botão de **som** (TTS da palavra alvo) e **fonética informal** gerada pelo LLM — como um brasileiro escreveria o som do inglês (ex. `gate` → `gueit`, `uncle` → `âncou`), sem IPA e sem repetir a palavra em português.

**Praticar por voz** abre uma janela da extensão (o popup do Chrome fecha ao perder o foco). Ao abrir, a extensão sobe o Whisper na CPU e o derruba quando a janela fecha. A conversa é em turnos no idioma alvo: você grava, o Whisper transcreve, o Ollama responde em uma ou duas frases, e o navegador lê a resposta. O tutor pratica inglês a partir do português, com o nível CEFR, o tema e as palavras do dia. **Encerrar** lista as palavras da conversa. Se você mesmo usou alguma que ainda estava em learning, o tutor sugere Learned; o toque é que grava. Quando as do dia acabam, o tutor segue puxando o banco, algumas por vez. O histórico não é salvo; o próximo microfone começa outra conversa.

## O que é

- Tema de aprendizado livre (editável a qualquer momento)
- Nível CEFR (A1–C2; padrão B1) para calibrar dificuldade do vocabulário
- LLM local gera ~300 palavras ou expressões curtas por clique em **Gerar palavras**, cada uma com uma frase de exemplo (sem sites)
- Fonética informal + TTS no tooltip do highlight
- Prática por voz em turnos (janela da extensão)
- Dedupe por termo: o banco é consultado antes/depois da geração
- Cota diária (1–15; padrão 5) sorteada do pool; Learned excluída
- Idioma fixo: português → inglês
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

2. No popup: ative **Usar LLM para gerar palavras**, teste a conexão.
3. Escolha o **nível CEFR**, opcionalmente um **tema** (vazio = “dia a dia”) e clique em **Gerar palavras** (pode levar alguns minutos — ~300 termos em lotes).
4. Navegue em sites no idioma de origem — as palavras do dia serão destacadas.
5. No destaque: ouça a pronúncia (ícone de som) e veja a fonética informal; a tradução **não** aparece de imediato. Só se clicar em **Mostrar tradução** (sinal de que ainda precisa reforço).
6. Se a palavra apareceu na página e você **não** pediu a tradução, no dia seguinte ela tende a ir para **learned** e some da cota diária.
7. Uma vez, registre o programa que sobe o Whisper (o id aparece em `chrome://extensions`):

```bash
npm run install-whisper-host -- -ExtensionId SEU_ID
```

8. **Praticar por voz** abre a janela e carrega o modelo medium na CPU. Toque no microfone para gravar e toque de novo para enviar — uma pausa para pensar não envia a frase. **Cancelar** descarta a gravação. Em cada fala do tutor, **Mostrar tradução** traz o texto na sua língua. Enquanto o tutor estiver falando, um toque no microfone interrompe o áudio e começa a gravar. Fechar a janela encerra o Whisper. Se o Ollama estiver offline, a janela avisa no mesmo tom do popup.

Sem LLM, a extensão usa a lista builtin PT→EN (TTS disponível; fonética só após gerar com LLM). A prática por voz precisa do Ollama alcançável.

## Privacidade

- Tema, palavras, SRS e config ficam em `chrome.storage.local` (com `unlimitedStorage`).
- Com LLM ativo, só o tema, CEFR e a lista de exclusão vão para o Ollama na sua máquina — não há extração de texto de páginas aleatórias. O par é sempre PT → EN.
- A síntese de voz (`speechSynthesis`, tooltip e tutor) roda no navegador, sem enviar o texto falado a um servidor nosso.
- A prática por voz grava o áudio no navegador e transcreve com Whisper local (`127.0.0.1:8178`), só enquanto a janela está aberta. O áudio não vai para o Google. O modelo de conversa continua no Ollama, de preferência na GPU.
- Permissão de host apenas para `127.0.0.1:11434` / `localhost:11434`.
- Sync na nuvem não está implementado.

## Estrutura

```
dom-english/
├── dist/
├── public/manifest.json
├── src/
│   ├── content/       ← highlights + tooltip (TTS + fonética)
│   ├── background/    ← service worker, tema via Ollama, turnos de voz
│   ├── popup/         ← tema, cota, LLM, atalho de voz
│   ├── voice/         ← página de prática por voz (STT + tutor + TTS)
│   ├── data/words.ts  ← fallback builtin
│   └── shared/        ← storage, SRS, Ollama, speech, prompt do tutor
└── scripts/build.mjs
```

## Roadmap

### Feito

- Tema → pool de vocabulário via LLM local (botão Gerar palavras)
- Dedupe no banco + exclusão de Learned na lista do dia
- Fonética informal + TTS no tooltip
- Prática por voz turn-based (STT do Chrome + Ollama + TTS)
- PT → EN, SRS leve, cota diária
- Fallback builtin sem LLM

### Ainda não

- Sync opcional (continuar local-first)
- Voz duplex, Whisper local, histórico de conversa persistido

## Licença

MIT — veja `LICENSE`.
