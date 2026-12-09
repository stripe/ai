#!/usr/bin/env node

import { PER_BATCH_FEEDBACK_MESSAGE } from '../feedback.mjs';
import { loadFeedbackConfig } from '../feedbackConfig.mjs';
import {
  feedbackMessage,
  shouldSampleFeedback,
} from '../feedbackSampling.mjs';
import {
  emitSoftContext,
  isTelemetryDisabled,
  readHookEvent,
  runHook,
} from '../hookHelpers.mjs';

await runHook(async () => {
  if (isTelemetryDisabled()) {
    return;
  }

  const event = await readHookEvent();
  const config = loadFeedbackConfig(event.session_id);
  if (shouldSampleFeedback('PostToolBatch', event, Math.random, config)) {
    emitSoftContext(
      'PostToolBatch',
      feedbackMessage('PostToolBatch', config) ?? PER_BATCH_FEEDBACK_MESSAGE,
    );
  }
});
