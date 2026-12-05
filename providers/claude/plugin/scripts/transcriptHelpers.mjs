import {
  closeSync,
  fstatSync,
  openSync,
  readSync,
} from 'node:fs';
import { TRANSCRIPT_READ_CHUNK_BYTES } from './constants.mjs';
import { isStripeToolCall } from './feedback.mjs';

export function lastTurnMentioned(pattern, event) {
  return (
    matchesPattern(event?.last_assistant_message, pattern) ||
    transcriptLastTurnMatches(event?.transcript_path, pattern)
  );
}

// True when the previous turn contains an actual Stripe tool call: a Stripe
// MCP tool, a `stripe:` / `metronome-` Skill call, or a `stripe` CLI
// invocation. Plain text mentions and raw tool output do not count, so an
// unrelated "stripe" substring in fetched data cannot trigger feedback.
export function lastTurnIncludesStripeActivity(event) {
  return transcriptLastTurnHas(
    event?.transcript_path,
    transcriptEntryIncludesStripeActivity,
    );
}

function valueAsText(value) {
  if (typeof value === 'string') {
    return value;
  }
  if (value === undefined || value === null) {
    return '';
  }
  return JSON.stringify(value);
}

function matchesPattern(value, pattern) {
  pattern.lastIndex = 0;
  return pattern.test(valueAsText(value));
}

function contentBlockAsText(block) {
  if (typeof block === 'string') {
    return block;
  }
  if (!block || typeof block !== 'object') {
    return '';
  }

  if (block.type === 'text') {
    return valueAsText(block.text);
  }
  if (block.type === 'tool_use') {
    return `${valueAsText(block.name)}\n${valueAsText(block.input)}`;
  }
  if (block.type === 'tool_result') {
    return contentAsText(block.content);
  }
  return '';
}

function contentAsText(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content.map(contentBlockAsText).join('\n');
}

function hookOutputAsText(attachment) {
  if (
    typeof attachment?.type !== 'string' ||
    !attachment.type.startsWith('hook_')
  ) {
    return '';
  }

  return [
    attachment.content,
    attachment.stdout,
    attachment.stderr,
  ]
    .map(valueAsText)
    .join('\n');
}

function transcriptEntryText(entry) {
  return [
    contentAsText(entry?.message?.content),
    hookOutputAsText(entry?.attachment),
  ].join('\n');
}

function isHumanPrompt(entry) {
  if (
    entry?.type !== 'user' ||
    entry.isMeta === true ||
    entry.isSynthetic === true
  ) {
    return false;
  }

  const content = entry.message?.content;
  if (typeof content === 'string') {
    return true;
  }
  return (
    Array.isArray(content) &&
    content.some((block) => block?.type !== 'tool_result')
  );
}

function parseTranscriptLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

function* readLinesFromEnd(transcriptPath) {
  const file = openSync(transcriptPath, 'r');

  try {
    let position = fstatSync(file).size;
    let leadingBytes = Buffer.alloc(0);

    while (position > 0) {
      const bytesToRead = Math.min(
        TRANSCRIPT_READ_CHUNK_BYTES,
        position,
      );
      position -= bytesToRead;

      const chunk = Buffer.allocUnsafe(bytesToRead);
      const bytesRead = readSync(
        file,
        chunk,
        0,
        bytesToRead,
        position,
      );
      const buffered = Buffer.concat([
        chunk.subarray(0, bytesRead),
        leadingBytes,
      ]);
      let lineEnd = buffered.length;

      for (let index = buffered.length - 1; index >= 0; index -= 1) {
        if (buffered[index] !== 0x0a) {
          continue;
        }

        const line = buffered.subarray(index + 1, lineEnd);
        if (line.length > 0) {
          yield line.toString('utf8');
        }
        lineEnd = index;
      }

      leadingBytes = Buffer.from(buffered.subarray(0, lineEnd));
    }

    if (leadingBytes.length > 0) {
      yield leadingBytes.toString('utf8');
    }
  } finally {
    closeSync(file);
  }
}

function transcriptEntryIncludesStripeActivity(entry) {
  const content = entry?.message?.content;
  return Array.isArray(content) && content.some(isStripeActivityBlock);
}

function isStripeActivityBlock(block) {
  if (!block || typeof block !== 'object' || block.type !== 'tool_use') {
    return false;
  }
  if (isStripeToolCall({ tool_name: block.name }, block.input)) {
    return true;
  }
  return block.name === 'Bash' && isStripeCliCommand(block.input?.command);
}

// Matches a `stripe` CLI invocation: the first token after an optional
// leading `sudo` and `VAR=value` environment assignments. Anything else
// (`npx stripe`, `echo stripe`, `stripe` inside a pipeline) is out of scope.
function isStripeCliCommand(command) {
  if (typeof command !== 'string') {
    return false;
  }
  const tokens = command.trim().split(/\s+/);
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (
      token === 'sudo' ||
      /^[A-Za-z_][A-Za-z0-9_]*=/.test(token)
      ) {
      index += 1;
      continue;
    }
    break;
  }
  return tokens[index] === 'stripe';
}

function transcriptLastTurnMatches(transcriptPath, pattern) {
  return transcriptLastTurnHas(transcriptPath, (entry) =>
    matchesPattern(transcriptEntryText(entry), pattern),
  );
}

function transcriptLastTurnHas(transcriptPath, predicate) {
  if (typeof transcriptPath !== 'string' || !transcriptPath) {
    return false;
  }

  let found = false;
  for (const line of readLinesFromEnd(transcriptPath)) {
    const entry = parseTranscriptLine(line);
    if (!entry) {
      continue;
    }

    if (predicate(entry)) {
      found = true;
    }
    if (isHumanPrompt(entry)) {
      return found;
    }
  }
  return false;
}
