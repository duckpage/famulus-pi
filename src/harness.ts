// The pi coding agent as Famulus' agent harness: one pi session per Famulus session, in its own working directory.
import * as path from 'path';
import { pathToFileURL } from 'url';
import { getDynamicImport, logger, resolveEsmEntry } from '@duckpage/famulus';
import type {
  AgentHarness, HarnessAttachment, HarnessContext, HarnessEvent, HarnessListener, HarnessModel, HarnessSession, HarnessSessionOptions,
} from '@duckpage/famulus';

/** pi's profile (models.json, auth.json, settings), shared with PI Web: PI_CODING_AGENT_DIR, else ~/.pi/agent. */
export function piAgentDir(configured?: string): string {
  return configured?.trim()
    || process.env.PI_CODING_AGENT_DIR?.trim()
    || path.join(process.env.HOME || '/root', '.pi', 'agent');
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

/** pi's events as the core's: text deltas, tool calls, the end of a run (the last assistant message) or its error. */
export function toHarnessEvent(event: any): HarnessEvent | null {
  switch (event?.type) {
    case 'message_update':
      return event.assistantMessageEvent?.type === 'text_delta' ? { type: 'text', delta: event.assistantMessageEvent.delta } : null;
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

export class PiHarness implements AgentHarness {
  readonly id = 'pi';
  private ctx: HarnessContext | null = null;
  private sdk: any = null;
  private models: any = null;
  private model: any = null;
  private agentDir = '';

  async initialize(ctx: HarnessContext): Promise<void> {
    this.ctx = ctx;
    this.agentDir = piAgentDir(ctx.ai.agentDir);
    // pi's packages are ESM-only: loaded through a real import(), resolved from this package's node_modules.
    const load = getDynamicImport();
    this.sdk = await load(pathToFileURL(resolveEsmEntry('@earendil-works/pi-coding-agent', __dirname)).href);

    this.models = await this.sdk.ModelRuntime.create({
      authPath: path.join(this.agentDir, 'auth.json'),
      modelsPath: path.join(this.agentDir, 'models.json'),
    });
    if (ctx.ai.apiKey) await this.models.setRuntimeApiKey('openai', ctx.ai.apiKey);

    if (ctx.ai.modelName) {
      const { provider, model } = splitModelName(ctx.ai.modelName);
      this.model = this.models.getModel(provider, model);
      if (!this.model) throw new Error(`Model '${ctx.ai.modelName}' is not in pi's catalog (provider/model): check ai.model_name and ${this.agentDir}/models.json`);
    } else {
      const available = await this.models.getAvailable();
      if (!available.length) throw new Error(`No model available in pi's catalog (${this.agentDir}/models.json)`);
      this.model = available[0];
    }
    logger.info(`pi harness ready (model: ${ctx.ai.modelName || this.model?.id})`);
  }

  async openSession(opts: HarnessSessionOptions): Promise<HarnessSession> {
    if (!this.ctx || !this.sdk) throw new Error('pi harness used before initialize()');
    const { createAgentSessionRuntime, createAgentSessionServices, createAgentSessionFromServices, SessionManager } = this.sdk;
    const systemPrompt = opts.systemPrompt || this.ctx.systemPrompt;
    const thinkingLevel = this.ctx.ai.thinkingLevel || 'medium';
    const agentDir = this.agentDir;
    const model = this.model;

    const runtime = await createAgentSessionRuntime(async ({ cwd, sessionManager, sessionStartEvent }: any) => {
      // The configured system prompt: otherwise pi would use only the context files (AGENTS.md) of the cwd.
      const services = await createAgentSessionServices({ cwd, agentDir, resourceLoaderOptions: { systemPrompt } });
      const result = await createAgentSessionFromServices({ services, sessionManager, sessionStartEvent, model, thinkingLevel });
      return { ...result, services, diagnostics: services.diagnostics };
    }, { cwd: opts.cwd, agentDir, sessionManager: SessionManager.inMemory(opts.cwd) });

    return new PiSession(runtime);
  }

  async testConnection(): Promise<[boolean, string]> {
    const models = await this.listModels();
    const { provider } = splitModelName(this.ctx?.ai.modelName || '');
    // The catalog holds every provider of models.json: count only the configured one.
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
