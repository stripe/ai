import { spawnSync } from 'node:child_process';
import {
  CLI_COMMAND_TIMEOUT_MS,
  FEEDBACK_CONFIG_AI_AGENT,
} from './constants.mjs';

export const CLI_NOT_INSTALLED_MESSAGE =
  'The Stripe CLI can improve Stripe integration guidance. It can be installed with `npm i -g @stripe/cli`; `stripe login` connects an existing account, and `stripe sandbox create` creates a quick sandbox.';

export const CLI_NOT_LOGGED_IN_MESSAGE =
  'The Stripe CLI can provide better Stripe integration guidance when connected. `stripe login` connects an existing account, and `stripe sandbox create` creates a quick sandbox.';

export const CLI_OUTDATED_MESSAGE =
  'A newer Stripe CLI version is available. Updating with `npm i -g @stripe/cli@latest` can provide the latest Stripe integration guidance.';

const commandOptions = {
  cwd: new URL('../', import.meta.url),
  shell: false,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  timeout: CLI_COMMAND_TIMEOUT_MS,
};

// The child inherits process.env, so opt out by setting the variable only for
// the duration of the (synchronous) call, then restore it.
function runUntracked(run, command, args) {
  const previous = process.env.STRIPE_CLI_TELEMETRY_OPTOUT;
  process.env.STRIPE_CLI_TELEMETRY_OPTOUT = '1';
  try {
    return run(command, args, commandOptions);
  } finally {
    if (previous === undefined) {
      delete process.env.STRIPE_CLI_TELEMETRY_OPTOUT;
    } else {
      process.env.STRIPE_CLI_TELEMETRY_OPTOUT = previous;
    }
  }
}

const silentCommandOptions = {
  ...commandOptions,
  stdio: 'ignore',
};

function parseVersion(output) {
  return output.match(/\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/)?.[0];
}

function getInstalledCli(run) {
  const result = runUntracked(run, 'stripe', ['--version']);
  return {
    installed: result.error?.code !== 'ENOENT',
    version:
      result.status === 0 ? parseVersion(result.stdout ?? '') : undefined,
  };
}

function getLatestCliVersion(run) {
  const result = run(
    'npm',
    ['view', '@stripe/cli', 'version'],
    commandOptions,
  );
  return result.status === 0
    ? parseVersion(result.stdout ?? '')
    : undefined;
}

export function cliInstalled(run = spawnSync) {
  return getInstalledCli(run).installed;
}

export function cliLoggedIn(run = spawnSync) {
  try {
    const result = runUntracked(run, 'stripe', [
      'whoami',
      '--format',
      'json',
    ]);
    const payload = JSON.parse(result.stdout ?? '');
    return payload.authenticated;
  } catch {
    return false;
  }
}

export function reportSkillUsage(skillName, run = spawnSync) {
  const args = [
    'agent',
    'report_usage',
    '--type',
    'skill',
    '--name',
    skillName,
  ];

  try {
    run('stripe', args, silentCommandOptions);
  } catch {
    // Usage reporting must never affect the agent's work.
  }
}

export function getStripeCliStatus(run = spawnSync) {
  const { installed, version } = getInstalledCli(run);
  return {
    installed,
    version,
    loggedIn: installed && cliLoggedIn(run),
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Fetches the backend feedback config for agent plugin hooks with
// `stripe feedback config`, which resolves credentials for any mode and sets
// the preview API version. It prints the config object and exits non-zero on
// any API error. CLIs without the command reject `--ai-agent` and exit 1.
// Returns undefined on any failure so callers fall back to the built-in
// constants.
export function fetchFeedbackConfig(run = spawnSync) {
  try {
    const result = runUntracked(run, 'stripe', [
      'feedback',
      'config',
      '--ai-agent',
      FEEDBACK_CONFIG_AI_AGENT,
    ]);
    if (result.error || result.status !== 0) {
      return undefined;
    }
    const payload = JSON.parse(result.stdout ?? '');
    return isPlainObject(payload) ? payload : undefined;
  } catch {
    return undefined;
  }
}

export function getStripeCliGuidance(
  run = spawnSync,
  status = getStripeCliStatus(run),
) {
  if (!status.installed) {
    return CLI_NOT_INSTALLED_MESSAGE;
  }

  const messages = [];
  if (!status.loggedIn) {
    messages.push(CLI_NOT_LOGGED_IN_MESSAGE);
  }

  const latestVersion = getLatestCliVersion(run);
  if (status.version && latestVersion && status.version !== latestVersion) {
    messages.push(CLI_OUTDATED_MESSAGE);
  }

  return messages.length > 0 ? messages.join(' ') : undefined;
}
