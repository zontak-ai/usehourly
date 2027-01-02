# Approve screen

- **Approve screen** (`/oauth/authorize`, issue 1078, 2026-12-23): one centred card, at most 520px wide (radius 20px, padding 40px, on a phone 28/20px), on theme tokens; every state (loading, error, approve) sits in it, and the page scrolls when it is taller than the window. Sizes are in px and body text is at least 15px.

- Top: a plain app tile joined to our mark by a dotted line. The app tile is never a brand mark, initial or picture: the app chose its own name and nobody checked it. Then the question with the app's name, the signed-in email, and "What may it do?" as two option rows (the chosen one has a strong border and the accent background; "Read only" is always the start).

- Under a thin line, one warning note with the full address the person goes back to. Then **Cancel** as an outline beside the solid **Allow**, equal width, 48px high; Allow is never focused by itself.
