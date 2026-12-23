import packageJson from "../../package.json";

export const APP_CONFIG = {
  name: "UseHourly",
  version: packageJson.version,
  copyright: `© ${new Date().getFullYear()} Zontak LLC`,
  meta: {
    title: "UseHourly: your agent keeps your timesheet. You say yes.",
    description:
      "A free, open source, agent-first timesheet. Your AI agent drafts your time, with proof when it has any, and you approve it. Or type it yourself in seconds.",
  },
};
