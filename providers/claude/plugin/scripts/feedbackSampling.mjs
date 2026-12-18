import {
  agentWorkMentions,
  batchIncludesFailedStripeTool,
  batchIncludesStripeTool,
  batchWorkMentions,
  isStripeToolCall,
  toolWorkMentions,
} from './feedback.mjs';
import { FEEDBACK_CONFIG_AI_AGENT } from './constants.mjs';
import { getHookArguments, sample } from './hookHelpers.mjs';
import { lastTurnMentioned } from './transcriptHelpers.mjs';

// Product terms and their multipliers, in the same shape as the backend
// feedback config's multipliers, which replace this list.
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

// Each hook event's key in the backend config's sampled_events, and the
// message id used when the config does not name one.
const REMOTE_EVENTS = {
  PostToolBatch: { sampledEvent: 'post_tool_batch', messageId: 'tool_batch' },
  PostToolUse: { sampledEvent: 'post_tool_use', messageId: 'agent' },
  PostToolUseFailure: { sampledEvent: 'tool_failure', messageId: 'tool_failure' },
  UserPromptSubmit: { sampledEvent: 'per_turn', messageId: 'per_turn' },
};

function sampledEvent(eventName, config) {
  return config?.[FEEDBACK_CONFIG_AI_AGENT]?.sampled_events?.[
    REMOTE_EVENTS[eventName]?.sampledEvent
  ];
}

// Returns the event's feedback message from the backend config: the agent's
// own messages first, then the shared ones. Undefined when the config has
// none, so callers fall back to their built-in message.
export function feedbackMessage(eventName, config) {
  const messageId =
    sampledEvent(eventName, config)?.message_id ??
    REMOTE_EVENTS[eventName]?.messageId;
  if (messageId === undefined) {
    return undefined;
  }
  return (
    config?.[FEEDBACK_CONFIG_AI_AGENT]?.feedback_messages?.[messageId] ??
    config?.shared?.feedback_messages?.[messageId]
  );
}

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

  const baseRate =
    sampledEvent(eventName, config)?.base_rate ?? policy.baseRate;
  if (!Number.isFinite(baseRate) || baseRate < 0 || baseRate > 1) {
    throw new Error('Invalid feedback base rate');
  }
  // The agent's multipliers replace the shared ones.
  const multipliers =
    config?.[FEEDBACK_CONFIG_AI_AGENT]?.multipliers ??
    config?.shared?.multipliers;
  const sampleRules = multipliers
    ? multiplierRules(multipliers)
    : defaultRules.sampleRules;

  const context = {
    event,
    checkEvent: (pattern) => policy.checkEvent(pattern, event),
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
