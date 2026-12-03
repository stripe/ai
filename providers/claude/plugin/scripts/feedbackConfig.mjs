import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

// Backend feedback configs are cached once per agent session in the plugin's
// persistent data directory, so later hooks in the session can read them
// without calling the API again.
export const FEEDBACK_CONFIG_DIR_NAME = 'feedback-config';

// Remove files that have not been saved or loaded for 7 days.
export const FEEDBACK_CONFIG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function feedbackConfigDir(env = process.env) {
  const dataDir = env.CLAUDE_PLUGIN_DATA;
  return dataDir ? join(dataDir, FEEDBACK_CONFIG_DIR_NAME) : undefined;
}

export function sanitizeSessionId(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return undefined;
  }
  return sessionId.replace(/[^A-Za-z0-9-]/g, '-');
}

// Returns undefined when there is nowhere to store the config: no plugin data
// directory, or no usable session id.
export function feedbackConfigPath(sessionId, env = process.env) {
  const dir = feedbackConfigDir(env);
  const safeSessionId = sanitizeSessionId(sessionId);
  if (!dir || !safeSessionId) {
    return undefined;
  }
  return join(dir, `${safeSessionId}.json`);
}

function removeStaleFiles(dir, now) {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    try {
      if (now - statSync(file).mtimeMs > FEEDBACK_CONFIG_MAX_AGE_MS) {
        rmSync(file, { force: true });
      }
    } catch {
      // Another session may have removed it already.
    }
  }
}

// Returns whether a config was saved or not
export function saveFeedbackConfig(
  sessionId,
  config,
  { env = process.env, now = Date.now() } = {},
) {
  const target = feedbackConfigPath(sessionId, env);
  if (!target || !isPlainObject(config)) {
    return false;
  }

  const dir = feedbackConfigDir(env);
  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, JSON.stringify(config));
    renameSync(tmp, target);
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      
    }
    return false;
  }

  // Best effort to remove stale files after saving a config
  try {
    removeStaleFiles(dir, now);
  } catch {
   
  }
  return true;
}

// Returns the cached config, or undefined when none is usable, so callers
// fall back to the built-in constants.
export function loadFeedbackConfig(sessionId, env = process.env) {
  const file = feedbackConfigPath(sessionId, env);
  if (!file) {
    return undefined;
  }
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
  if (!isPlainObject(config)) {
    return undefined;
  }
  // Mark the file as in use, so stale cleanup only removes configs that no
  // hook has read for FEEDBACK_CONFIG_MAX_AGE_MS.
  try {
    const now = new Date();
    utimesSync(file, now, now);
  } catch {
  }
  return config;
}
