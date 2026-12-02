#!/usr/bin/env node

import { reportSkillUsage } from '../cli.mjs';
import { CLI_COMMAND_TIMEOUT_MS } from '../constants.mjs';
import {
  AGENT_FEEDBACK_MESSAGE,
  getStripeSkillName,
} from '../feedback.mjs';
import { loadFeedbackConfig } from '../feedbackConfig.mjs';
import { shouldSampleFeedback } from '../feedbackSampling.mjs';
import {
  emitSoftContext,
  getHookArguments,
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
  const argumentsValue = getHookArguments(event);
  const skillName = getStripeSkillName(
    event,
    argumentsValue,
  );

  if (skillName) {
    reportSkillUsage(
      skillName,
      config?.misc_constants?.cli_command_timeout_ms ?? CLI_COMMAND_TIMEOUT_MS,
    );
  }

  if (shouldSampleFeedback('PostToolUse', event, Math.random, config)) {
    emitSoftContext(
      'PostToolUse',
      config?.feedback_messages?.agent ?? AGENT_FEEDBACK_MESSAGE,
    );
  }
});
