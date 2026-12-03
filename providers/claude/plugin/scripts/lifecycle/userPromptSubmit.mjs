#!/usr/bin/env node

import { PER_TURN_FEEDBACK_MESSAGE } from '../feedback.mjs';
import { loadFeedbackConfig } from '../feedbackConfig.mjs';
import { shouldSampleFeedback } from '../feedbackSampling.mjs';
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
  if (shouldSampleFeedback('UserPromptSubmit', event, Math.random, config)) {
    emitSoftContext(
      'UserPromptSubmit',
      config?.feedback_messages?.per_turn ?? PER_TURN_FEEDBACK_MESSAGE,
    );
  }
});
