import { describe, expect, it } from "vitest";

import { amountsClientId, shareCreateInput } from "@/lib/share-create-input";

const clients = [
  { id: "c1", projects: [{ id: "p1" }, { id: "p2" }, { id: "p3" }] },
  { id: "c2", projects: [{ id: "p4" }] },
];
const BASE = { from: "2026-10-12", to: "2026-10-18", includeNotes: true, expiresInDays: 30 };
const input = (scope: string, includeAmounts: boolean) => shareCreateInput({ ...BASE, scope, includeAmounts, clients });

describe("the share form's request: which client a link's amounts belong to", () => {
  it("names the client of a client scope and the owning client of a project scope", () => {
    expect(amountsClientId("c:c1", clients)).toBe("c1");
    expect(amountsClientId("p:p4", clients)).toBe("c2");
  });

  it("names no client for every client, nothing chosen or an unknown id", () => {
    expect(amountsClientId("all", clients)).toBeUndefined();
    expect(amountsClientId("", clients)).toBeUndefined();
    expect(amountsClientId("p:unknown", clients)).toBeUndefined();
    expect(amountsClientId("c:unknown", clients)).toBeUndefined();
  });

  it("sends one client with amounts on when the box is ticked", () => {
    expect(input("c:c1", true)).toEqual({ ...BASE, clientId: "c1", includeAmounts: true });
  });

  it("sends a project with its owning client only when amounts are on", () => {
    expect(input("p:p1", true)).toEqual({ ...BASE, projectId: "p1", clientId: "c1", includeAmounts: true });
    const off = input("p:p1", false);
    expect(off).toEqual({ ...BASE, projectId: "p1", includeAmounts: false });
    expect(off).not.toHaveProperty("clientId");
  });

  it("sends the same hours-only request as before when the box is left unticked", () => {
    expect(input("c:c1", false)).toEqual({ ...BASE, clientId: "c1", includeAmounts: false });
  });

  it("never sends amounts for every client, even with the box ticked", () => {
    for (const scope of ["all", ""]) {
      const everything = input(scope, true);
      expect(everything).toEqual({ ...BASE, includeAmounts: false });
      expect(everything).not.toHaveProperty("clientId");
      expect(everything).not.toHaveProperty("projectId");
    }
  });
});
