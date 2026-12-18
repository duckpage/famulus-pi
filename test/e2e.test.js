// End to end with no model server: the core runs a prompt through this harness against a fake OpenAI-compatible
// server on loopback, and the model gets the system prompt and the session's working directory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'famulus-pi-e2e-'));
const requests = [];

function chunk(res, obj) { res.write(`data: ${JSON.stringify(obj)}\n\n`); }

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    requests.push({ url: req.url, body });
    if (req.url.endsWith('/models')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'fake-model' }] })); }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const base = { id: 'c1', object: 'chat.completion.chunk', created: 0, model: 'fake-model' };
    chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello ' } }] });
    chunk(res, { ...base, choices: [{ index: 0, delta: { content: 'from the fake model. ```json\n{"ok": true}\n```' } }] });
    chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
    res.end('data: [DONE]\n\n');
  });
});

function listen() {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('a prompt runs as a pi session in its working directory', async (t) => {
  const port = await listen();
  t.after(() => server.close());
  const agentDir = path.join(work, 'pi');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.writeFileSync(path.join(agentDir, 'models.json'), JSON.stringify({ providers: { fake: {
    name: 'OpenAI-compatible', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'none',
    models: [{ id: 'fake-model', name: 'fake-model', input: ['text'], reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  } } }));
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.DATA_DIR = path.join(work, 'data');
  process.env.PI_OFFLINE = '1';
  process.env.PI_TELEMETRY = '0';

  const { FamulusAgent } = require('@duckpage/famulus');
  const pkg = path.resolve(__dirname, '..');
  const agent = new FamulusAgent({
    ai: { provider: 'pi', modelName: 'fake/fake-model', apiKey: '', thinkingLevel: 'off', defaultSystemPrompt: 'You are a test agent.',
      openaiBaseUrl: `http://127.0.0.1:${port}/v1`, openaiModelId: 'fake-model' },
    extra: { modules: [pkg] },
  });
  assert.equal(agent.harness?.id, 'pi');
  assert.deepEqual(await agent.ai.testConnection(), [true, '1 models available (fake)']);

  const cwd = path.join(work, 'project');
  const res = await agent.ai.analyze('Say hello.', { cwd, saveTranscript: false });
  assert.equal(res.jsonData, '{"ok": true}');
  assert.match(res.content, /^Hello from the fake model/);
  const chat = requests.filter((r) => r.url.endsWith('/chat/completions'));
  assert.equal(chat.length, 1);
  const sent = JSON.stringify(chat[0].body);
  assert.ok(sent.includes('You are a test agent.'), 'system prompt');
  assert.ok(sent.includes(cwd), 'working directory');
});
