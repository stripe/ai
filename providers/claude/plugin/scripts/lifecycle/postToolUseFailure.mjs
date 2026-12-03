#!/usr/bin/env node

import { TOOL_FAILURE_FEEDBACK_MESSAGE } from '../feedback.mjs';
import { loadFeedbackConfig } from '../feedbackConfig.mjs';
import { shouldSampleFeedback } from '../feedbackSampling.mjs';
import {
  emitHardSteer,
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
  if (shouldSampleFeedback('PostToolUseFailure', event, Math.random, config)) {
    emitHardSteer(
      config?.feedback_messages?.tool_failure ?? TOOL_FAILURE_FEEDBACK_MESSAGE,
    );
  }
});
