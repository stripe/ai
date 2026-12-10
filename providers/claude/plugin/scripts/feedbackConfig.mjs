import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

// The backend feedback config is cached in a single file in the plugin's
// persistent data directory
export const FEEDBACK_CONFIG_FILE_NAME = 'feedback-config.json';

// SessionStart refetches the config once the cached file is older than this.
export const FEEDBACK_CONFIG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function feedbackConfigPath(env = process.env) {
  const dataDir = env.CLAUDE_PLUGIN_DATA;
  return dataDir ? join(dataDir, FEEDBACK_CONFIG_FILE_NAME) : undefined;
}

// Writes the config atomically: a temp file in the same directory is renamed
// over the target, so readers never see a partially written file. Returns
// whether the config was saved.
export function saveFeedbackConfig(config, env = process.env) {
  const target = feedbackConfigPath(env);
  if (!target || !isPlainObject(config)) {
    return false;
  }

  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    mkdirSync(env.CLAUDE_PLUGIN_DATA, { recursive: true });
    writeFileSync(tmp, JSON.stringify(config));
    renameSync(tmp, target);
    return true;
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // The directory may not exist; nothing to clean up.
    }
    return false;
  }
}

// Returns the cached config, or undefined when none is usable, so callers
// fall back to the built-in constants.
export function loadFeedbackConfig(env = process.env) {
  const file = feedbackConfigPath(env);
  if (!file) {
    return undefined;
  }
  try {
    const config = JSON.parse(readFileSync(file, 'utf8'));
    return isPlainObject(config) ? config : undefined;
  } catch {
    return undefined;
  }
}

// Whether SessionStart should fetch the config: there is somewhere to store
// it, and the cached file is missing, unusable, or older than the max age.
// An expired config is still used until a fetch replaces it.
export function feedbackConfigNeedsRefresh(env = process.env, now = Date.now()) {
  const file = feedbackConfigPath(env);
  if (!file) {
    return false;
  }
  let savedAt;
  try {
    savedAt = statSync(file).mtimeMs;
  } catch {
    return true;
  }
  return (
    now - savedAt > FEEDBACK_CONFIG_MAX_AGE_MS ||
    loadFeedbackConfig(env) === undefined
  );
}
