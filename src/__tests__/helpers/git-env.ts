/**
 * Names of the GIT_* variables in `env`. A git hook sets GIT_DIR and related variables for every program it starts,
 * so tests that run git in a temp folder must drop them first.
 */
export const gitVariableNames = (env: NodeJS.ProcessEnv): string[] =>
  Object.keys(env).filter((key) => key.startsWith("GIT_"));
