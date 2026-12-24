---
name: dia-multi-tab-research
description: Gather and synthesize context across open Dia Browser tabs safely within a single bound profile and tight token budget.
---

# Dia Multi-Tab Research

1. List open tabs via `dia_tab_list` scoped to the bound profile (note pinned and sleeping tabs).
2. Avoid waking sleeping tabs unnecessarily; filter by title/domain first.
3. Keep untrusted page excerpts framed inside their session nonce tags and cite exact URLs in your summary.
