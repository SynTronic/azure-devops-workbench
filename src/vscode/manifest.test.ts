import { expect, test } from 'vitest';
import manifest from '../../package.json';

// `vsce package` accepts such a manifest without a word. See ADR 0002.
test('the extension enables no proposed VS Code API', () => {
  expect(manifest).not.toHaveProperty('enabledApiProposals');
});
