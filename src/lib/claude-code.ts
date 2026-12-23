/** The two terminal commands that connect Claude Code (not the Claude app): `add` first, then `login`, which opens the browser. */
export function claudeCodeCommands(endpoint = "https://usehourly.app/api/mcp") {
  return {
    add: `claude mcp add --transport http usehourly ${endpoint}`,
    login: "claude mcp login usehourly",
  };
}
