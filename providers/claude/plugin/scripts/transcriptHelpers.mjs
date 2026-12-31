import {
  closeSync,
  fstatSync,
  openSync,
  readSync,
} from 'node:fs';
import { TRANSCRIPT_READ_CHUNK_BYTES } from './constants.mjs';
import { isStripeToolCall } from './feedback.mjs';

function toolActivityMatches(entry, pattern) {
  const content = entry.message?.content;
  if (entry.type !== 'assistant' || !Array.isArray(content)) {
    return false;
  }
  return content.some((block) => {
    if (block?.type !== 'tool_use') {
      return false;
    }
    if (block.name === 'Write' || block.name === 'Edit') {
      const writtenText = block.name === 'Write'
        ? block.input?.content
        : block.input?.new_string;
      return (
        matchesPattern(block.input?.file_path, pattern) ||
        matchesPattern(writtenText, pattern)
      );
    }
    return (
      isStripeToolCall({ tool_name: block.name }, block.input) &&
      (matchesPattern(block.name, pattern) ||
        matchesPattern(block.input, pattern))
    );
  });
}

function matchesPattern(value, pattern) {
  pattern.lastIndex = 0;
  return pattern.test(
    typeof value === 'string' ? value : JSON.stringify(value ?? ''),
  );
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

export function lastTurnMatches(pattern, event) {
  const transcriptPath = event?.transcript_path;
  if (typeof transcriptPath !== 'string' || !transcriptPath) {
    return false;
  }

  let matched = false;
  for (const line of readLinesFromEnd(transcriptPath)) {
    const entry = parseTranscriptLine(line);
    if (!entry) {
      continue;
    }

    if (isHumanPrompt(entry)) {
      return matched;
    }
    matched ||= toolActivityMatches(entry, pattern);
  }
  return false;
}
