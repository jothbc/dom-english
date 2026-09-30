---
name: spa infinite scroll rescan
overview: "Highlights já rodam no init + MutationObserver; o bug era replacementCount global. Agora contagem ao vivo + rescan scoped + soft nav backup."
todos:
  - id: live-cap
    content: "Trocar replacementCount acumulativo por contagem ao vivo de .dom-english-word"
    status: completed
  - id: scoped-rescan
    content: "MutationObserver: debounce + walk só em addedNodes/characterData (fallback body)"
    status: completed
isProject: false
---

# Rescan em SPA / infinite list

## Quando aplica

1. Init → `walk(body)`
2. MutationObserver → rescan dos nós adicionados (debounce 80ms)
3. Soft nav (`popstate` / `hashchange` / `pushState` / `replaceState`) → nudge rescan

## Fix feito

- Cap = highlights **vivos** no DOM (`querySelectorAll`), não contador monotônico
- SPA/infinite list: ao remover nós antigos, o cap “libera” de novo
