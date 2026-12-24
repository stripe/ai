import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  FEEDBACK_CONFIG_MAX_AGE_MS,
  feedbackConfigNeedsRefresh,
  feedbackConfigPath,
  loadFeedbackConfig,
  saveFeedbackConfig,
} from '../../../../../providers/claude/plugin/scripts/feedbackConfig.mjs';

const CONFIG = {
  claude: {
    sampled_events: { per_turn: { base_rate: 0.5, message_id: 'per_turn' } },
  },
  shared: { feedback_messages: { per_turn: 'hello' } },
};

function withDataDir(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'stripe-plugin-data-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir, env: { CLAUDE_PLUGIN_DATA: dataDir } };
}

function setSavedAt(env, ms) {
  utimesSync(feedbackConfigPath(env), ms / 1000, ms / 1000);
}

test('saves and loads one config file, creating the data directory', (t) => {
  const { dataDir } = withDataDir(t);
  const env = { CLAUDE_PLUGIN_DATA: join(dataDir, 'missing') };

  assert.equal(saveFeedbackConfig(CONFIG, env), true);
  assert.deepEqual(loadFeedbackConfig(env), CONFIG);
  // No temp files are left behind.
  assert.deepEqual(readdirSync(env.CLAUDE_PLUGIN_DATA), [
    'feedback-config.json',
  ]);
});

test('overwrites the saved config', (t) => {
  const { env } = withDataDir(t);
  const updated = { ...CONFIG, shared: { feedback_messages: {} } };

  saveFeedbackConfig(CONFIG, env);
  saveFeedbackConfig(updated, env);

  assert.deepEqual(loadFeedbackConfig(env), updated);
});

test('does nothing without CLAUDE_PLUGIN_DATA', () => {
  assert.equal(feedbackConfigPath({}), undefined);
  assert.equal(saveFeedbackConfig(CONFIG, {}), false);
  assert.equal(loadFeedbackConfig({}), undefined);
  assert.equal(feedbackConfigNeedsRefresh({}), false);
});

test('only saves plain object configs', (t) => {
  const { env } = withDataDir(t);

  for (const config of [undefined, null, [], 'config']) {
    assert.equal(saveFeedbackConfig(config, env), false);
  }
  assert.equal(loadFeedbackConfig(env), undefined);
});

test('treats corrupt or non-object files as missing', (t) => {
  const { env } = withDataDir(t);

  for (const contents of ['not json', '[]', 'null', '"config"']) {
    writeFileSync(feedbackConfigPath(env), contents);
    assert.equal(loadFeedbackConfig(env), undefined);
    assert.equal(feedbackConfigNeedsRefresh(env), true);
  }
});

test('returns false when the data directory cannot be written', (t) => {
  const { dataDir } = withDataDir(t);
  // A file where the directory should be makes mkdir fail.
  const blocked = join(dataDir, 'blocked');
  writeFileSync(blocked, '');

  assert.equal(
    saveFeedbackConfig(CONFIG, { CLAUDE_PLUGIN_DATA: blocked }),
    false,
  );
});

test('needs a refresh when the config is missing or expired', (t) => {
  const { env } = withDataDir(t);
  const now = Date.now();
  assert.equal(feedbackConfigNeedsRefresh(env, now), true);

  saveFeedbackConfig(CONFIG, env);
  setSavedAt(env, now - FEEDBACK_CONFIG_MAX_AGE_MS + 60_000);
  assert.equal(feedbackConfigNeedsRefresh(env, now), false);

  setSavedAt(env, now - FEEDBACK_CONFIG_MAX_AGE_MS - 60_000);
  assert.equal(feedbackConfigNeedsRefresh(env, now), true);
  // An expired config is still used until a fetch replaces it.
  assert.deepEqual(loadFeedbackConfig(env), CONFIG);
});

test('loading does not extend the config lifetime', (t) => {
  const { env } = withDataDir(t);
  const now = Date.now();
  saveFeedbackConfig(CONFIG, env);
  setSavedAt(env, now - FEEDBACK_CONFIG_MAX_AGE_MS - 60_000);

  loadFeedbackConfig(env);

  assert.equal(feedbackConfigNeedsRefresh(env, now), true);
});

test('saving resets the config lifetime', (t) => {
  const { env } = withDataDir(t);
  saveFeedbackConfig(CONFIG, env);
  setSavedAt(env, Date.now() - FEEDBACK_CONFIG_MAX_AGE_MS - 60_000);

  saveFeedbackConfig(CONFIG, env);

  assert.equal(feedbackConfigNeedsRefresh(env), false);
});
