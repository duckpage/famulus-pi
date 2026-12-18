// pi's events become the core's, and the module offers the harness under the id ai.provider uses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MODULE, toHarnessEvent, splitModelName, messageText, piSettings, providerConfig } = require('../dist/index');

test('the module provides the pi harness and needs no config section', () => {
  assert.equal(MODULE.name, 'pi');
  assert.equal(MODULE.harness.id, 'pi');
  assert.equal(MODULE.isAvailable({ ai: {} }), true);
});

test('text deltas, tool calls and the end of a run are mapped', () => {
  assert.deepEqual(toHarnessEvent({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Hi' } }), { type: 'text', delta: 'Hi' });
  assert.equal(toHarnessEvent({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: '…' } }), null);
  assert.deepEqual(toHarnessEvent({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'bash', args: { command: 'ls' } }),
    { type: 'tool_start', toolCallId: 't1', name: 'bash', args: { command: 'ls' } });
  assert.deepEqual(toHarnessEvent({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'bash', isError: true }),
    { type: 'tool_end', toolCallId: 't1', name: 'bash', isError: true });
  const messages = [
    { role: 'user', content: 'Do it' },
    { role: 'assistant', stopReason: 'stop', content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'Done' }, { type: 'text', text: '.' }] },
  ];
  assert.deepEqual(toHarnessEvent({ type: 'agent_end', messages, willRetry: false }), { type: 'end', text: 'Done.' });
});

test('a run pi will retry is not the end, and a model error is an error', () => {
  assert.equal(toHarnessEvent({ type: 'agent_end', messages: [], willRetry: true }), null);
  const failed = [{ role: 'assistant', stopReason: 'error', errorMessage: 'connection refused', content: [] }];
  assert.deepEqual(toHarnessEvent({ type: 'agent_end', messages: failed }), { type: 'error', message: 'connection refused' });
});

test('model names split on the first slash', () => {
  assert.deepEqual(splitModelName('malleus/qwen/qwen3-32b'), { provider: 'malleus', model: 'qwen/qwen3-32b' });
  assert.deepEqual(splitModelName('openai'), { provider: 'openai', model: '' });
  assert.equal(messageText({ content: 'plain' }), 'plain');
});

test('a whole assistant message is an event; user messages and failed ones are not', () => {
  assert.deepEqual(toHarnessEvent({ type: 'message_end', message: { role: 'assistant', stopReason: 'toolUse', content: [{ type: 'text', text: 'Reading.' }] } }),
    { type: 'message', text: 'Reading.' });
  assert.equal(toHarnessEvent({ type: 'message_end', message: { role: 'user', content: 'hi' } }), null);
  assert.equal(toHarnessEvent({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', content: [] } }), null);
});

test('the pi section has defaults for slow local models', () => {
  assert.deepEqual(piSettings(), { bashTimeoutS: 900, httpIdleTimeoutMs: 1800000, providerTimeoutMs: 3600000 });
  assert.deepEqual(piSettings({ bash_timeout_s: 60, http_idle_timeout_ms: 0 }), { bashTimeoutS: 60, httpIdleTimeoutMs: 0, providerTimeoutMs: 3600000 });
});

test('the ai section becomes a pi provider; explicit details win over the server', () => {
  const ai = { openaiBaseUrl: 'http://m/v1', openaiModelId: 'qwen', apiKey: 'k', openaiReasoning: true, openaiThinkingFormat: 'qwen', openaiSupportsImages: false };
  const p = providerConfig(ai, { contextWindow: 32768, images: true });
  assert.equal(p.baseUrl, 'http://m/v1');
  assert.equal(p.apiKey, 'k');
  assert.deepEqual(p.models[0].input, ['text']);
  assert.equal(p.models[0].contextWindow, 32768);
  assert.deepEqual(p.models[0].compat, { thinkingFormat: 'qwen' });
  assert.equal(providerConfig({ ...ai, openaiContextWindow: 8192 }, { contextWindow: 32768, images: false }).models[0].contextWindow, 8192);
});

test('the pi section is described for the CLI and the app', () => {
  const { validateSection } = require('@duckpage/famulus');
  const { MODULE } = require('../dist/index');
  const schema = MODULE.configSection.schema;
  assert.deepEqual(validateSection(schema, { bash_timeout_s: 900, http_idle_timeout_ms: 0, provider_timeout_ms: 3600000 }), []);
  assert.equal(validateSection(schema, { bash_timeout_s: 0, bash_timeout: 9 }).length, 2);
});
