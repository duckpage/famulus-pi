// @duckpage/famulus-pi: the module that gives Famulus the pi coding agent as its agent harness.
import { BaseModule } from '@duckpage/famulus';
import { PiHarness } from './harness';

export class PiModule extends BaseModule {
  name = 'pi';
  description = 'Agent harness: prompts run as sessions of the pi coding agent (settings in the optional `pi:` section)';
  readonly harness = new PiHarness();

  // The optional `pi:` section, for the CLI and the app.
  readonly configSection = {
    section: 'pi',
    title: 'Agent harness (pi)',
    description: 'Timeouts for slow local models. Restart after a change.',
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bash_timeout_s: { type: 'integer', title: 'Shell command timeout (seconds)', minimum: 1, default: 900 },
        http_idle_timeout_ms: { type: 'integer', title: 'Max wait without bytes from the model (ms)', minimum: 0, default: 1800000, description: '0 = never' },
        provider_timeout_ms: { type: 'integer', title: 'Timeout of one request to the model (ms)', minimum: 0, default: 3600000 },
      },
    },
  };

  setup(): void {}
}

export const MODULE = new PiModule();
export { PiHarness, piSettings, providerConfig, splitModelName, messageText, toHarnessEvent, SESSIONS_DIR } from './harness';
