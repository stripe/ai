#!/usr/bin/env node

import {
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

// Fetch once per session id. Startup, /clear, and forks get a new id; a
// resumed session's file was deleted by SessionEnd. An existing file means the
// config was already fetched, e.g. when the same session is resumed in parallel.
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

  const status = getStripeCliStatus();

  if (fetchConfig && status.loggedIn) {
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
