#!/usr/bin/env node

import {
  cliInstalled,
  fetchFeedbackConfig,
  getStripeCliGuidance,
  getStripeCliStatus,
} from '../cli.mjs';
import {
  feedbackConfigPath,
  loadFeedbackConfig,
  saveFeedbackConfig,
} from '../feedbackConfig.mjs';
import {
  emitSoftContext,
  isTelemetryDisabled,
  readHookEvent,
  runHook,
} from '../hookHelpers.mjs';

// Fetch once per session id. Startup, /clear, and forks get a new id. A resumed
// session keeps its id, so it reuses the config saved when it started, as does
// the same session resumed in parallel.
function needsFeedbackConfig(sessionId) {
  return (
    !isTelemetryDisabled() &&
    feedbackConfigPath(sessionId) !== undefined &&
    loadFeedbackConfig(sessionId) === undefined
  );
}

await runHook(async () => {
  const event = await readHookEvent();
  const showGuidance = event.source === 'startup';
  const fetchConfig = needsFeedbackConfig(event.session_id);
  if (!showGuidance && !fetchConfig) {
    return;
  }

  // Only the startup guidance needs the login check (`stripe whoami`).
  const status = showGuidance
    ? getStripeCliStatus()
    : { installed: cliInstalled() };

  
  if (fetchConfig && status.installed) {
    const config = fetchFeedbackConfig();
    if (config) {
      saveFeedbackConfig(event.session_id, config);
    }
  }

  if (showGuidance) {
    const message = getStripeCliGuidance(undefined, status);
    if (message) {
      emitSoftContext('SessionStart', message);
    }
  }
});
