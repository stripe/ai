#!/usr/bin/env node

import { deleteFeedbackConfig } from '../feedbackConfig.mjs';
import { readHookEvent, runHook } from '../hookHelpers.mjs';

await runHook(async () => {
  const event = await readHookEvent();
  deleteFeedbackConfig(event.session_id);
});
