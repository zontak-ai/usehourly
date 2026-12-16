import { describe, expect, it } from "vitest";

import { device, fakeServer } from "./helpers/fake-sync-server";

const MONDAY = { from: "2026-10-19", to: "2026-10-25" };

/**
 * Drops the connection right after the server answers the next write of this kind, so the pull that normally follows
 * cannot refresh the row: what the device keeps is exactly what it made of the server's answer.
 */
function dropAfterAnswer(server: ReturnType<typeof fakeServer>, kind: "create" | "update") {
  const { remote, state } = server;
  const goOffline = () => {
    state.online = false;
  };
  if (kind === "create") {
    const create = remote.create;
    remote.create = async (input) => create(input).finally(goOffline);
  } else {
    const update = remote.update;
    remote.update = async (input) => update(input).finally(goOffline);
  }
}

describe("local-first entries keep who logged them", () => {
  it("an entry an assistant logged keeps its 'by Flow' mark after an edit on the device syncs", async () => {
    const server = fakeServer();
    server.direct.add({ id: "e1", logged_by: "Flow" });
    const phone = device(server);
    await phone.engine.start();
    await phone.engine.sync();

    dropAfterAnswer(server, "update");
    phone.engine.update({ id: "e1", minutes: 45 });
    await phone.engine.sync();
    expect(phone.engine.isOffline).toBe(true);
    expect(phone.engine.pending).toBe(0);

    const stored = phone.store.snapshot().entries.find((e) => e.id === "e1");
    expect(stored).toMatchObject({ minutes: 45 });
    expect(stored?.logged_by).toBe("Flow");
    expect(phone.engine.list(MONDAY)).toMatchObject([{ id: "e1", minutes: 45, logged_by: "Flow" }]);
  });

  it("an entry the person made on the device is stored with no mark (logged_by null)", async () => {
    const server = fakeServer();
    const phone = device(server);
    await phone.engine.start();
    await phone.engine.sync();

    dropAfterAnswer(server, "create");
    const made = phone.engine.create({ projectId: "p1", date: "2026-10-20", minutes: 30 });
    await phone.engine.sync();
    expect(phone.engine.isOffline).toBe(true);
    expect(phone.engine.pending).toBe(0);

    const stored = phone.store.snapshot().entries.find((e) => e.id === made.id);
    expect(stored).toMatchObject({ minutes: 30 });
    expect(stored?.logged_by).toBeNull();
  });
});
