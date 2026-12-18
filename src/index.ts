// @duckpage/famulus-pi: the module that gives Famulus the pi coding agent as its agent harness.
import { BaseModule } from '@duckpage/famulus';
import { PiHarness } from './harness';

export class PiModule extends BaseModule {
  name = 'pi';
  description = 'Agent harness: prompts run as sessions of the pi coding agent';
  readonly harness = new PiHarness();

  setup(): void {}
}

export const MODULE = new PiModule();
export { PiHarness, piAgentDir, splitModelName, messageText, toHarnessEvent } from './harness';
