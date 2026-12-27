import os from 'node:os';
import path from 'node:path';

export interface VexonPaths {
  homeDir: string;
  vexonDir: string;
  configFile: string;
  agentDir: string;
  modelsFile: string;
  authFile: string;
  settingsFile: string;
  sessionsDir: string;
}

export function resolveHomeDir(env: NodeJS.ProcessEnv = process.env, fallback = os.homedir()): string {
  const custom = env.VEXON_TEST_HOME?.trim();
  if (custom) return path.resolve(custom);
  return path.resolve(fallback);
}

export function resolveVexonPaths(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = resolveHomeDir(env),
): VexonPaths {
  const overrideHome = env.VEXON_HOME?.trim();
  const vexonDir = overrideHome ? path.resolve(overrideHome) : path.join(homeDir, '.vexon');
  const overrideAgentDir = env.VEXON_CODING_AGENT_DIR?.trim();
  const agentDir = overrideAgentDir ? path.resolve(overrideAgentDir) : path.join(vexonDir, 'agent');

  return {
    homeDir,
    vexonDir,
    configFile: path.join(vexonDir, 'config.json'),
    agentDir,
    modelsFile: path.join(agentDir, 'models.json'),
    authFile: path.join(agentDir, 'auth.json'),
    settingsFile: path.join(agentDir, 'settings.json'),
    sessionsDir: path.join(agentDir, 'sessions'),
  };
}
