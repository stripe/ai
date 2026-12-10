#!/usr/bin/env node

import {
  cliInstalled,
  fetchFeedbackConfig,
  getStripeCliGuidance,
  getStripeCliStatus,
} from '../cli.mjs';
import {
  feedbackConfigNeedsRefresh,
  saveFeedbackConfig,
} from '../feedbackConfig.mjs';
import {
  emitSoftContext,
  isTelemetryDisabled,
  readHookEvent,
  runHook,
} from '../hookHelpers.mjs';

await runHook(async () => {
  const event = await readHookEvent();
  const showGuidance = event.source === 'startup';
  // The cached config is shared by every session and refreshed once it
  // expires, so most session starts skip the fetch.
  const fetchConfig = !isTelemetryDisabled() && feedbackConfigNeedsRefresh();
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
      saveFeedbackConfig(config);
    }
  }

  if (showGuidance) {
    const message = getStripeCliGuidance(undefined, status);
    if (message) {
      emitSoftContext('SessionStart', message);
    }
  }
});
