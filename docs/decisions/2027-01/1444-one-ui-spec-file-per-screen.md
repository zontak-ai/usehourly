# Each screen has its own UI spec file (issue 1444, 2027-01-02)

**Why.** In 7 days, 13 rebases ended in a conflict in `docs/ui-spec.md`, and each one made the job build and be reviewed again. Every UI change updates the spec, and the entries under "Per page" were long single lines side by side.

**What.** The rules of one screen are in `docs/ui-spec/pages/<screen>.md`. A blank line stands between the pieces of a page file, so that two changes to different topics of one screen can also merge. The words of the moved rules did not change.

**What stays in `docs/ui-spec.md`.** The rules that serve several screens, the colour legend and the links to the page files. Two jobs that change the same shared rule can still conflict.

**No `components.md`.** Moving a whole section into another single file does not prevent a conflict: two jobs that change the same lines collide in either file.

**Guard.** `src/__tests__/ui-spec-pages.test.ts` fails when a screen entry is added under "Per page" of `docs/ui-spec.md`, and names the file it belongs in.
