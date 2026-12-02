import {
  agentWorkMentions,
  batchIncludesFailedStripeTool,
  batchIncludesStripeTool,
  batchWorkMentions,
  isStripeToolCall,
  toolWorkMentions,
} from './feedback.mjs';
import { getHookArguments, sample } from './hookHelpers.mjs';
import { lastTurnMentioned } from './transcriptHelpers.mjs';

// Product terms and their multipliers, in the same shape as the backend
// feedback config's sample_rates.multipliers, which replaces this list.
export const DEFAULT_MULTIPLIERS = [
  { term: 'stripe', multiplier: 1 },
  { term: 'metronome', multiplier: 10 },
];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Terms match literally and case-insensitively.
export function multiplierRules(multipliers) {
  return multipliers.map(({ term, multiplier }) => {
    const pattern = new RegExp(escapeRegExp(term), 'i');
    return { matches: ({ checkEvent }) => checkEvent(pattern), multiplier };
  });
}

// Tune feedback sampling here. Unmatched events use defaultRate; baseRate is
// only used by matching multiplier rules. The last matching rule wins.
export const feedbackSampling = {
  defaultRate: 0,
  // For testing, append a rule with rate: 1 instead of a multiplier.
  // Exact rates still respect eventConditions.
  sampleRules: multiplierRules(DEFAULT_MULTIPLIERS),
  events: {
    PostToolBatch: {
      eventConditions: (event) =>
        batchIncludesStripeTool(event) &&
        !batchIncludesFailedStripeTool(event),
      baseRate: 0.001,
      checkEvent: batchWorkMentions,
    },
    PostToolUse: {
      eventConditions: (event) =>
        event.tool_name === 'Agent' &&
        event.tool_response?.status === 'completed',
      baseRate: 0.001,
      checkEvent: agentWorkMentions,
    },
    PostToolUseFailure: {
      eventConditions: (event) =>
        isStripeToolCall(event, getHookArguments(event)),
      baseRate: 1,
      checkEvent: toolWorkMentions,
    },
    UserPromptSubmit: {
      baseRate: 0.01,
      checkEvent: lastTurnMentioned,
    },
  },
};

// Remote config field for each event's base rate.
const REMOTE_BASE_RATE_FIELDS = {
  PostToolBatch: 'post_tool_batch',
  PostToolUse: 'post_tool_use',
  PostToolUseFailure: 'tool_failure',
  UserPromptSubmit: 'per_turn',
};

// config is the session's saved backend feedback config. Any field it omits
// falls back to the built-in value in defaultRules.
export function feedbackSampleRate(
  eventName,
  event,
  config,
  defaultRules = feedbackSampling,
) {
  const policy = Object.hasOwn(defaultRules.events, eventName)
    ? defaultRules.events[eventName]
    : undefined;
  if (!policy || (policy.eventConditions && !policy.eventConditions(event))) {
    return 0;
  }

  const sampleRates = config?.sample_rates;
  const baseRate =
    sampleRates?.base_rates?.[REMOTE_BASE_RATE_FIELDS[eventName]] ??
    policy.baseRate;
  if (!Number.isFinite(baseRate) || baseRate < 0 || baseRate > 1) {
    throw new Error('Invalid feedback base rate');
  }
  const sampleRules = sampleRates?.multipliers
    ? multiplierRules(sampleRates.multipliers)
    : defaultRules.sampleRules;
  const checkOptions = {
    transcriptReadChunkBytes:
      config?.misc_constants?.transcript_read_chunk_bytes,
  };

  const context = {
    event,
    checkEvent: (pattern) => policy.checkEvent(pattern, event, checkOptions),
  };
  let rate = defaultRules.defaultRate;
  // Optional event rules run after shared rules, so they take precedence.
  for (const rule of [...sampleRules, ...(policy.sampleRules ?? [])]) {
    if (!rule.matches(context)) {
      continue;
    }
    const hasRate = Object.hasOwn(rule, 'rate');
    const hasMultiplier = Object.hasOwn(rule, 'multiplier');
    if (hasRate === hasMultiplier) {
      throw new Error('Sampling rules must specify either rate or multiplier');
    }
    const value = hasRate ? rule.rate : rule.multiplier;
    if (!Number.isFinite(value) || value < 0 || (hasRate && value > 1)) {
      throw new Error('Invalid feedback sampling rule');
    }
    rate = hasRate ? value : Math.min(1, baseRate * value);
  }
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new Error('Invalid feedback sampling rate');
  }
  return rate;
}

export function shouldSampleFeedback(
  eventName,
  event,
  random = Math.random,
  config = undefined,
) {
  const rate = feedbackSampleRate(eventName, event, config);
  return rate > 0 && sample(rate, random);
}
