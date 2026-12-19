// The pi coding agent as Famulus' agent harness: one pi session per Famulus session, in its own working directory.
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { getDynamicImport, logger, resolveEsmEntry } from '@duckpage/famulus';
import type {
  AgentHarness, HarnessAttachment, HarnessContext, HarnessEvent, HarnessListener, HarnessModel, HarnessSession,
  HarnessSessionOptions, HarnessTool,
} from '@duckpage/famulus';

/** Where a session's pi transcript is kept, inside its working directory: what `resume` reopens. */
export const SESSIONS_DIR = path.join('.famulus', 'sessions');

/** The `pi:` config section, with the defaults local models need (pi's own are a few minutes). */
export interface PiSettings {
  /** Default timeout of the agent's shell commands: pi's bash tool has none, a hung command blocks the session. */
  bashTimeoutS: number;
  /** Max wait without bytes from the model. 0 = never. */
  httpIdleTimeoutMs: number;
  /** Timeout of one request to the model. */
  providerTimeoutMs: number;
}

export function piSettings(section: Record<string, any> = {}): PiSettings {
  const ms = (value: any, fallback: number) => (typeof value === 'number' && value >= 0 ? value : fallback);
  return {
    bashTimeoutS: Number(section.bash_timeout_s) > 0 ? Number(section.bash_timeout_s) : 900,
    httpIdleTimeoutMs: ms(section.http_idle_timeout_ms, 1800000),
    providerTimeoutMs: ms(section.provider_timeout_ms, 3600000),
  };
}

/** "<provider>/<model>": split on the first slash only, model ids may contain more. */
export function splitModelName(name: string): { provider: string; model: string } {
  const i = name.indexOf('/');
  return i === -1 ? { provider: name, model: '' } : { provider: name.slice(0, i), model: name.slice(i + 1) };
}

/** The text of an assistant message: its text blocks, in order. */
export function messageText(message: any): string {
  if (!message) return '';
  if (typeof message === 'string') return message;
  const content = message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('');
  return '';
}

/** pi's events as the core's: text deltas, whole messages, tool calls, the end of a run (the last assistant message) or its error. */
export function toHarnessEvent(event: any): HarnessEvent | null {
  switch (event?.type) {
    case 'message_update':
      return event.assistantMessageEvent?.type === 'text_delta' ? { type: 'text', delta: event.assistantMessageEvent.delta } : null;
    case 'message_end': {
      if (event.message?.role !== 'assistant' || event.message.stopReason === 'error') return null;
      const text = messageText(event.message);
      return text ? { type: 'message', text } : null;
    }
    case 'tool_execution_start':
      return { type: 'tool_start', toolCallId: event.toolCallId, name: event.toolName, args: event.args };
    case 'tool_execution_end':
      return { type: 'tool_end', toolCallId: event.toolCallId, name: event.toolName, isError: !!event.isError };
    case 'agent_end': {
      if (event.willRetry) return null; // pi retries on its own: the run is not over
      const last = [...(event.messages || [])].reverse().find((m: any) => m?.role === 'assistant');
      if (last?.stopReason === 'error') return { type: 'error', message: last.errorMessage || 'the model returned an error' };
      return { type: 'end', text: messageText(last) };
    }
    default:
      return null;
  }
}

/** The model of the `ai` section as a pi provider: an OpenAI-compatible server (Malleus, llama.cpp, vLLM...). */
export function providerConfig(ai: HarnessContext['ai'], server: { contextWindow: number | null; images: boolean }): any {
  const thinkingFormat = ai.openaiReasoning && ai.openaiThinkingFormat ? ai.openaiThinkingFormat : undefined;
  return {
    name: 'OpenAI-compatible',
    baseUrl: ai.openaiBaseUrl,
    api: 'openai-completions',
    apiKey: ai.apiKey || process.env.OPENAI_API_KEY || 'none',
    models: [{
      id: ai.openaiModelId,
      name: ai.openaiModelDisplayName || ai.openaiModelId,
      reasoning: !!ai.openaiReasoning,
      ...(ai.openaiReasoning && ai.openaiThinkingLevelMap ? { thinkingLevelMap: ai.openaiThinkingLevelMap } : {}),
      // The explicit setting wins over what the server says.
      input: (ai.openaiSupportsImages ?? server.images) ? ['text', 'image'] : ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: ai.openaiContextWindow || server.contextWindow || 128000,
      maxTokens: ai.openaiMaxTokens || 16384,
      ...(thinkingFormat ? { compat: { thinkingFormat } } : {}),
    }],
  };
}

/** Context window and image support, as the server's /models tells them (llama.cpp and Malleus do). */
async function serverModelInfo(ai: HarnessContext['ai']): Promise<{ contextWindow: number | null; images: boolean }> {
  try {
    const apiKey = ai.apiKey || process.env.OPENAI_API_KEY || '';
    const res = await fetch(`${ai.openaiBaseUrl.replace(/\/+$/, '')}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list: any[] = ((await res.json()) as any)?.data || [];
    const entry = list.find((m) => m?.id === ai.openaiModelId) || (list.length === 1 ? list[0] : null);
    const ctx = Number(entry?.meta?.n_ctx ?? entry?.meta?.n_ctx_train ?? entry?.context_length);
    const modalities: any[] = entry?.architecture?.input_modalities || [];
    return { contextWindow: ctx > 0 ? ctx : null, images: modalities.includes('image') };
  } catch (exc: any) {
    logger.warning(`pi: model details not read from ${ai.openaiBaseUrl}/models: ${exc?.message || exc}`);
    return { contextWindow: null, images: false };
  }
}

export class PiHarness implements AgentHarness {
  readonly id = 'pi';
  private ctx: HarnessContext | null = null;
  private sdk: any = null;
  private typebox: any = null;
  private models: any = null;
  private model: any = null;
  private settings: PiSettings = piSettings();
  private agentDir = '';

  async initialize(ctx: HarnessContext): Promise<void> {
    this.ctx = ctx;
    this.settings = piSettings(ctx.settings);
    // pi's own profile (auth, global skills and extensions) lives in the agent's data, never in the user's ~/.pi.
    this.agentDir = ctx.dataDir;
    fs.mkdirSync(this.agentDir, { recursive: true });
    // pi's packages are ESM-only: loaded through a real import(), resolved from this package's node_modules.
    const load = getDynamicImport();
    const piEntry = resolveEsmEntry('@earendil-works/pi-coding-agent', __dirname);
    this.sdk = await load(pathToFileURL(piEntry).href);
    this.typebox = await load(pathToFileURL(resolveEsmEntry('typebox', path.dirname(piEntry))).href);

    // No models.json: the catalog is pi's built-in providers plus the model of the `ai` section, in memory.
    this.models = await this.sdk.ModelRuntime.create({ authPath: path.join(this.agentDir, 'auth.json'), modelsPath: null });
    const { ai } = ctx;
    const providerId = ai.openaiProviderId || 'llama';
    if (ai.openaiBaseUrl && ai.openaiModelId) this.models.registerProvider(providerId, providerConfig(ai, await serverModelInfo(ai)));
    if (ai.apiKey) await this.models.setRuntimeApiKey('openai', ai.apiKey);

    const name = ai.modelName || (ai.openaiBaseUrl && ai.openaiModelId ? `${providerId}/${ai.openaiModelId}` : '');
    if (name) {
      const { provider, model } = splitModelName(name);
      this.model = this.models.getModel(provider, model);
      if (!this.model) throw new Error(`Model '${name}' is not in pi's catalog (provider/model): check ai.model_name and ai.openai_*`);
    } else {
      const available = await this.models.getAvailable();
      if (!available.length) throw new Error('No model available to pi: set ai.openai_base_url and ai.openai_model_id');
      this.model = available[0];
    }
    logger.info(`pi harness ready (model: ${this.model.provider}/${this.model.id})`);
  }

  /** A core tool as a pi tool: its JSON schema as is, its text as the result. */
  private piTool(tool: HarnessTool): any {
    return {
      name: tool.name,
      label: tool.name,
      description: tool.description,
      parameters: this.typebox.Type.Unsafe(tool.parameters),
      async execute(_toolCallId: string, params: any, signal: AbortSignal | undefined) {
        const text = await tool.execute(params, signal || new AbortController().signal);
        return { content: [{ type: 'text', text }], details: {} };
      },
    };
  }

  async openSession(opts: HarnessSessionOptions): Promise<HarnessSession> {
    if (!this.ctx || !this.sdk) throw new Error('pi harness used before initialize()');
    const { createAgentSessionRuntime, createAgentSessionServices, createAgentSessionFromServices, SessionManager, SettingsManager } = this.sdk;
    const systemPrompt = opts.systemPrompt || this.ctx.systemPrompt;
    // The core's skills (the modules', then the owner's), read in place next to the ones pi finds in the cwd.
    const additionalSkillPaths = (this.ctx.skillsDirs || []).filter((dir) => fs.existsSync(dir));
    // A run may override the instance's thinking level (e.g. off for a translation).
    const thinkingLevel = (opts as HarnessSessionOptions & { thinkingLevel?: string }).thinkingLevel ?? this.ctx.ai.thinkingLevel ?? 'medium';
    const { agentDir, model, models } = this;
    const { bashTimeoutS, httpIdleTimeoutMs, providerTimeoutMs } = this.settings;
    const customTools = (opts.tools || []).map((t) => this.piTool(t));

    const settingsManager = SettingsManager.inMemory({
      httpIdleTimeoutMs,
      enableInstallTelemetry: false, // no install ping to pi.dev, no attribution headers
      retry: { provider: { timeoutMs: providerTimeoutMs } },
    });
    const bashTimeout = {
      name: 'famulus-bash-timeout',
      hidden: true,
      factory: (pi: any) => {
        pi.on('tool_call', (event: any) => {
          if (event.toolName === 'bash' && event.input && event.input.timeout === undefined) event.input.timeout = bashTimeoutS;
        });
      },
    };

    // A file-backed session in the working directory, so it can be resumed after a restart.
    const sessionDir = path.join(opts.cwd, SESSIONS_DIR);
    fs.mkdirSync(sessionDir, { recursive: true });
    const resumable = !!opts.resume && fs.existsSync(opts.resume);
    if (opts.resume && !resumable) logger.warning(`pi: session ${opts.resume} not found, starting a new one`);
    const sessionManager = resumable
      ? SessionManager.open(opts.resume, sessionDir, opts.cwd)
      : SessionManager.create(opts.cwd, sessionDir);

    const runtime = await createAgentSessionRuntime(async ({ cwd, sessionManager: sm, sessionStartEvent }: any) => {
      // The configured system prompt: otherwise pi would use only the context files (AGENTS.md) of the cwd.
      const services = await createAgentSessionServices({
        cwd, agentDir, settingsManager, modelRuntime: models,
        resourceLoaderOptions: { systemPrompt, additionalSkillPaths, extensionFactories: [bashTimeout] },
      });
      const result = await createAgentSessionFromServices({ services, sessionManager: sm, sessionStartEvent, model, thinkingLevel, customTools });
      return { ...result, services, diagnostics: services.diagnostics };
    }, { cwd: opts.cwd, agentDir, sessionManager });

    return new PiSession(runtime);
  }

  async testConnection(): Promise<[boolean, string]> {
    const models = await this.listModels();
    const provider = this.model?.provider || '';
    // The catalog holds every built-in provider too: count only the configured one.
    const own = provider ? models.filter((m) => m.provider === provider) : models;
    return [true, `${own.length} models available${provider ? ` (${provider})` : ''}`];
  }

  async listModels(): Promise<HarnessModel[]> {
    if (!this.models) throw new Error('pi harness used before initialize()');
    return (await this.models.getAvailable()).map((m: any) => ({ ...m, provider: m.provider, id: m.id, name: m.name }));
  }
}

class PiSession implements HarnessSession {
  private listeners = new Set<HarnessListener>();
  private unsubscribe: () => void;
  private lastEnd: HarnessEvent | null = null;

  constructor(private runtime: any) {
    this.unsubscribe = runtime.session.subscribe((event: any) => {
      const mapped = toHarnessEvent(event);
      if (!mapped) return;
      if (mapped.type === 'end' || mapped.type === 'error') this.lastEnd = mapped;
      for (const listener of this.listeners) {
        try {
          listener(mapped);
        } catch (exc: any) {
          logger.warning(`pi session listener failed: ${exc?.message || exc}`);
        }
      }
    });
  }

  get id(): string {
    return this.runtime.session.sessionId;
  }

  get resumeRef(): string {
    return this.runtime.session.sessionManager?.getSessionFile?.() || '';
  }

  async prompt(text: string, attachments: HarnessAttachment[] = []): Promise<string> {
    this.lastEnd = null;
    const images = attachments.map((a) => ({ type: 'image', data: a.data, mimeType: a.mimeType }));
    await this.runtime.session.prompt(text, images.length ? { images } : undefined);
    await this.runtime.session.agent.waitForIdle();
    const end = this.lastEnd as HarnessEvent | null;
    if (end?.type === 'error') throw new Error(`pi: ${end.message}`);
    return end?.type === 'end' ? end.text : '';
  }

  subscribe(listener: HarnessListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async abort(): Promise<void> {
    await this.runtime.session.abort();
  }

  async dispose(): Promise<void> {
    this.unsubscribe();
    this.listeners.clear();
    await this.runtime.dispose();
  }
}
