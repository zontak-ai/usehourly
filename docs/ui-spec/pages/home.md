# Home page

- **The home page lines up and stays short (issue 252, redesign 2026-10-24):** every framed block (header, the promises cards, the closing panel, footer) shares ONE left and right edge (`max-w-6xl px-6`); the media (the terminal and the screens deck) share one narrower centred width (`max-w-4xl`). Sections are bands that alternate the page colour and `--landing-band` (globals.css `.landing`), each `py-16 md:py-20`.

- Order (issue 875, `components/landing-agent-first.tsx`): the hero with the Inbox picture; **the three steps** (Connect your agent, It drafts with proof, You say yes: three numbered cards, the third marked "Your step" with an accent ring); **the two doors** (a card for people with the outline "Create a free account", a card for agents with the two Claude Code commands in copy boxes and the MCP address), side by side from 1024px and stacked below; the terminal; the deck; the four promises; the closing panel.

- "Connect your agent" is a link once on the page, the hero's solid button. The deck shows THREE screens (Time, Inbox, Invoices), labelled as in the menu; nothing repeats it (the feature grid was removed). One card style (`bg-card`, `--shadow-sheet`, `ring-foreground/10`, `rounded-3xl`). The closing panel is `bg-amber-soft` in light and the card colour in dark **[checked: `e2e/landing-layout.spec.ts`, `e2e/landing-deck.spec.ts`]**.
