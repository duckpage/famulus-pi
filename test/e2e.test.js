// End to end with no model server: the core's harness client and this harness against a fake OpenAI-compatible
// server on loopback. The model gets the system prompt and the working directory, calls a core tool, and a session
// resumed from its file carries on the earlier conversation.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'famulus-pi-e2e-'));
const requests = [];

function chunk(res, obj) { res.write(`data: ${JSON.stringify(obj)}\n\n`); }

// Answers with text, or with a call to the `lookup` tool when the prompt asks for it and no tool result came back yet.
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    requests.push({ url: req.url, body });
    if (req.url.endsWith('/models')) {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: 'fake-model', meta: { n_ctx: 32768 } }] }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const base = { id: 'c1', object: 'chat.completion.chunk', created: 0, model: 'fake-model' };
    const messages = body.messages || [];
    const sent = JSON.stringify(messages);
    const toolResult = messages.find((m) => m.role === 'tool');
    if (sent.includes('Run echo with bash') && !toolResult) {
      chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_2', type: 'function', function: { name: 'bash', arguments: '{"command":"sleep 5; echo done"}' } }] } }] });
      chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
    } else if (sent.includes('Use the lookup tool') && !toolResult) {
      chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"key":"colour"}' } }] } }] });
      chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
    } else {
      const text = toolResult ? `The tool said: ${typeof toolResult.content === 'string' ? toolResult.content : JSON.stringify(toolResult.content)}` : 'Hello from the fake model. ```json\n{"ok": true}\n```';
      chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: text } }] });
      chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
    }
    res.end('data: [DONE]\n\n');
  });
});

let agent;
let harness;

test.before(async () => {
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  // Nothing may come from or go to a real pi profile.
  process.env.PI_CODING_AGENT_DIR = path.join(work, 'not-used');
  process.env.DATA_DIR = path.join(work, 'data');
  process.env.PI_OFFLINE = '1';
  process.env.PI_TELEMETRY = '0';
  // The owner's skills: the core hands their folder to the harness.
  process.env.SKILLS_DIR = path.join(work, 'skills');
  fs.mkdirSync(path.join(process.env.SKILLS_DIR, 'quote-builder'), { recursive: true });
  fs.writeFileSync(path.join(process.env.SKILLS_DIR, 'quote-builder', 'SKILL.md'),
    '---\nname: quote-builder\ndescription: Builds a quote from a price list.\n---\n\nRead the price list, then write the quote.\n');
  const { FamulusAgent } = require('@duckpage/famulus');
  agent = new FamulusAgent({
    ai: { provider: 'pi', modelName: '', apiKey: '', thinkingLevel: 'medium', defaultSystemPrompt: 'You are a test agent.',
      openaiBaseUrl: `http://127.0.0.1:${port}/v1`, openaiModelId: 'fake-model', openaiProviderId: 'fake',
      openaiReasoning: true, openaiThinkingFormat: 'qwen-chat-template' },
    extra: { modules: [path.resolve(__dirname, '..')], pi: { bash_timeout_s: 1 } },
  });
  harness = agent.harness;
});

test.after(() => server.close());

test('a prompt runs as a pi session in its working directory, on the model of the ai section', async () => {
  assert.equal(harness?.id, 'pi');
  assert.deepEqual(await agent.ai.testConnection(), [true, '1 models available (fake)']);
  assert.equal(fs.existsSync(process.env.PI_CODING_AGENT_DIR), false, 'no pi profile outside the data directory');
  assert.equal(fs.existsSync(path.join(process.env.DATA_DIR, 'harness', 'pi', 'models.json')), false, 'no models.json');

  const cwd = path.join(work, 'project');
  const res = await agent.ai.analyze('Say hello.', { cwd, saveTranscript: false });
  assert.equal(res.jsonData, '{"ok": true}');
  assert.match(res.content, /^Hello from the fake model/);
  const chat = requests.filter((r) => r.url.endsWith('/chat/completions'));
  assert.equal(chat.length, 1);
  const sent = JSON.stringify(chat[0].body);
  assert.ok(sent.includes('You are a test agent.'), 'system prompt');
  assert.ok(sent.includes(cwd), 'working directory');
  assert.ok(sent.includes('quote-builder') && sent.includes('Builds a quote from a price list.'), 'the core\'s skills are offered');
});

test('the model calls a core tool and gets its text back', async () => {
  const cwd = path.join(work, 'tools');
  const calls = [];
  const lookup = {
    name: 'lookup',
    description: 'Looks a value up.',
    parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
    async execute(args) { calls.push(args); return 'blue'; },
  };
  const session = await harness.openSession({ cwd, tools: [lookup] });
  const events = [];
  session.subscribe((e) => events.push(e.type));
  try {
    const answer = await session.prompt('Use the lookup tool for the colour.');
    assert.deepEqual(calls, [{ key: 'colour' }]);
    assert.match(answer, /The tool said: .*blue/);
    assert.ok(events.includes('tool_start') && events.includes('tool_end') && events.includes('message'), events.join(','));
    const lastTools = requests.filter((r) => r.url.endsWith('/chat/completions')).at(-1).body.tools || [];
    assert.ok(lastTools.some((t) => t.function?.name === 'lookup'), 'the tool is offered to the model');
  } finally {
    await session.dispose();
  }
});

test('a session can turn thinking off while the global setting keeps it on', async () => {
  const normal = await harness.openSession({ cwd: path.join(work, 'thinking-normal') });
  try {
    await normal.prompt('Say hello.');
    const body = requests.filter((r) => r.url.endsWith('/chat/completions')).at(-1).body;
    assert.equal(body.chat_template_kwargs?.enable_thinking, true);
  } finally {
    await normal.dispose();
  }
  const off = await harness.openSession({ cwd: path.join(work, 'thinking-off'), thinkingLevel: 'off' });
  try {
    await off.prompt('Say hello.');
    const body = requests.filter((r) => r.url.endsWith('/chat/completions')).at(-1).body;
    assert.equal(body.chat_template_kwargs?.enable_thinking, false);
  } finally {
    await off.dispose();
  }
});

test('a session resumed from its file carries on the earlier conversation', async () => {
  const cwd = path.join(work, 'resume');
  const first = await harness.openSession({ cwd });
  await first.prompt('Remember the word pineapple.');
  const ref = first.resumeRef;
  await first.dispose();
  assert.ok(ref.startsWith(path.join(cwd, '.famulus', 'sessions')), ref);
  assert.ok(fs.existsSync(ref));

  const again = await harness.openSession({ cwd, resume: ref });
  try {
    await again.prompt('Which word?');
    const sent = JSON.stringify(requests.at(-1).body.messages);
    assert.ok(sent.includes('Remember the word pineapple.'), 'the earlier prompt is in the context');
    assert.equal(again.resumeRef, ref);
  } finally {
    await again.dispose();
  }

  const fresh = await harness.openSession({ cwd, resume: path.join(cwd, 'missing.jsonl') });
  try {
    await fresh.prompt('Hello?');
    assert.ok(!JSON.stringify(requests.at(-1).body.messages).includes('pineapple'), 'an unknown reference starts a new session');
  } finally {
    await fresh.dispose();
  }
});

test('a shell command without a timeout gets the one of the pi section', async () => {
  const session = await harness.openSession({ cwd: path.join(work, 'bash') });
  try {
    const started = Date.now();
    const answer = await session.prompt('Run echo with bash.');
    // pi.bash_timeout_s is 1: `sleep 5` is stopped, and the model reads that it timed out.
    assert.match(answer, /timed out|timeout/i, answer);
    assert.doesNotMatch(answer, /done/);
    assert.ok(Date.now() - started < 4500, 'stopped before the command ended');
  } finally {
    await session.dispose();
  }
});
