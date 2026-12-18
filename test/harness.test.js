// pi's events become the core's, and the module offers the harness under the id ai.provider uses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MODULE, toHarnessEvent, splitModelName, messageText, piAgentDir } = require('../dist/index');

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

test('model names split on the first slash, and the profile follows PI_CODING_AGENT_DIR', () => {
  assert.deepEqual(splitModelName('malleus/qwen/qwen3-32b'), { provider: 'malleus', model: 'qwen/qwen3-32b' });
  assert.deepEqual(splitModelName('openai'), { provider: 'openai', model: '' });
  assert.equal(messageText({ content: 'plain' }), 'plain');
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = '/data/pi';
  assert.equal(piAgentDir(), '/data/pi');
  assert.equal(piAgentDir(' /elsewhere '), '/elsewhere');
  if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
});
