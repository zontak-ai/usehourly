/** The live site's MCP address, for text that is not rendered by the site it describes (the static home page). */
export const MCP_ENDPOINT = "https://usehourly.app/api/mcp";

/** The two terminal commands that connect Claude Code (not the Claude app): `add` first, then `login`, which opens the browser. */
export function claudeCodeCommands(endpoint = MCP_ENDPOINT) {
  return {
    add: `claude mcp add --transport http usehourly ${endpoint}`,
    login: "claude mcp login usehourly",
  };
}
