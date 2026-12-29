// The sample-data demo may not connect an assistant, so its Inbox is always empty. For the Inbox picture this makes a
// throwaway account on the LOCAL app, with the demo's client names, and lets an "assistant" draft time through the MCP
// endpoint, the same way a real one does.
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];
const PROJECTS = [
  { client: "Northwind Studio", color: "#2563c9", name: "Website redesign", hourlyRate: 9500 },
  { client: "Fable Labs", color: "#10b981", name: "Mobile app", hourlyRate: 11000 },
];
// daysAgo, project, minutes, note, proof
const DRAFTS = [
  [0, "Northwind Studio / Website redesign", 90, "Checkout form: errors show beside their field", ["PR 48 merged"]],
  [0, "Fable Labs / Mobile app", 45, "Fixed the focus order of the menu", ["Tests green"]],
  [1, "Fable Labs / Mobile app", 120, "Offline list keeps its place after a reload", ["PR 131 merged"]],
  [1, "Northwind Studio / Website redesign", 30, "Compressed the homepage pictures"],
];

function localDay(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

async function answer(response) {
  if (!response.ok()) throw new Error(`${response.url()} answered ${response.status()}`);
  return response.json();
}

/** Signs `page` in as a new account whose Inbox holds four drafts. Leaves the theme as it was. */
export async function fillInbox(page, base) {
  if (!LOCAL_HOSTS.includes(new URL(base).hostname)) throw new Error("fillInbox makes an account: local app only");
  const call = async (path, data) =>
    (await answer(await page.request.post(`${base}/api/trpc/${path}`, { data }))).result.data;

  await page.context().clearCookies({ name: /authjs/ });
  const user = { name: "Dana", email: `pictures-${Date.now()}@example.com`, password: crypto.randomUUID() };
  await call("account.register", user);
  const { csrfToken } = await answer(await page.request.get(`${base}/api/auth/csrf`));
  await page.request.post(`${base}/api/auth/callback/credentials`, {
    form: { csrfToken, email: user.email, password: user.password },
    maxRedirects: 0,
  });

  for (const { client, color, ...project } of PROJECTS) {
    const { id: clientId } = await call("clients.create", { name: client, color });
    const { id: projectId } = await call("project.create", { clientId, ...project });
    await call("entry.create", { projectId, date: localDay(1), minutes: 150, note: "Planning and review" });
  }
  const { token } = await call("account.createApiToken", { name: "Claude", access: "write", expires: "never" });
  for (const [daysAgo, project, minutes, note, proof] of DRAFTS) {
    const reply = await page.request.post(`${base}/api/mcp`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream" },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "log_time", arguments: { project, date: localDay(daysAgo), minutes, note, proof } },
      },
    });
    const { result } = await answer(reply);
    if (!result || result.isError) throw new Error(`log_time refused: ${note}`);
  }
}
