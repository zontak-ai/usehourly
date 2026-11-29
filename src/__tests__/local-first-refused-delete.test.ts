import { describe, expect, it } from "vitest";

import { device, fakeServer } from "./helpers/fake-sync-server";

const MONDAY = { from: "2026-10-19", to: "2026-10-25" };
const INVOICE_MESSAGE =
  "This entry is on invoice INV-2026-004, so it can't be deleted. Delete the invoice first to free its time.";

describe("local-first: a delete the server refuses", () => {
  it("brings the entry back and tells the person why", async () => {
    const server = fakeServer();
    server.direct.add({ id: "e1" });
    const phone = device(server);
    await phone.engine.start();
    await phone.engine.sync();
    server.state.refuseDeletes = INVOICE_MESSAGE;

    phone.engine.delete({ id: "e1" });
    expect(phone.engine.list(MONDAY).map((e) => e.id)).not.toContain("e1");

    await phone.engine.sync();
    expect(phone.engine.list(MONDAY).map((e) => e.id)).toContain("e1");
    expect(phone.refused).toEqual([INVOICE_MESSAGE]);
    expect(phone.engine.pending).toBe(0);
    expect(server.entries.has("e1")).toBe(true);
    expect(server.state.calls).toContain("delete:e1");
  });

  it("stays silent when the entry was already gone on the server", async () => {
    const server = fakeServer();
    server.direct.add({ id: "e1" });
    const phone = device(server);
    await phone.engine.start();
    await phone.engine.sync();
    server.direct.remove("e1");

    phone.engine.delete({ id: "e1" });
    await phone.engine.sync();
    expect(phone.refused).toEqual([]);
    expect(phone.engine.pending).toBe(0);
    expect(phone.engine.list(MONDAY).map((e) => e.id)).not.toContain("e1");
  });
});
