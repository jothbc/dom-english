---
name: highlight link click passthrough
overview: "Clique simples no highlight abre o tooltip e bloqueia navegação do <a>; Ctrl/Cmd(+modificadores) deixa o browser seguir o link."
todos:
  - id: prevent-plain-click
    content: "preventDefault no clique simples quando .dom-english-word está em a[href]"
    status: completed
  - id: ctrl-cmd-passthrough
    content: "Ctrl/Cmd/Shift/Alt+click não intercepta; hint no tooltip"
    status: completed
isProject: false
---

# Highlight dentro de links

- Clique simples → tooltip (`preventDefault` se dentro de `a[href]`)
- Ctrl/Cmd (+ Shift/Alt) → navegação nativa do link
- Hint no tooltip: "Ctrl+clique…" / "⌘+clique…"
