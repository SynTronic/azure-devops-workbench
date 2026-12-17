import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { Readable } from 'node:stream';

interface Screen {
  /** What a program needs in its environment to draw on this screen. */
  environment: Record<string, string>;
  close(): void;
}

/** A Linux machine without a screen, such as a container, gets one in memory; any other draws on its own. */
export async function openScreen(): Promise<Screen> {
  if (process.platform !== 'linux' || process.env.DISPLAY) return { environment: {}, close() {} };

  // Xvfb takes a free display and writes its number to file descriptor 3.
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x800x24'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  });
  const display = await Promise.race([
    once(xvfb.stdio[3] as Readable, 'data'),
    once(xvfb, 'exit').then(() => {
      throw new Error('Xvfb ended before it opened a screen.');
    }),
  ]).catch((cause) => {
    throw new Error('There is no screen for the VS Code window. Install Xvfb or set DISPLAY.', { cause });
  });
  return { environment: { DISPLAY: `:${String(display).trim()}` }, close: () => xvfb.kill() };
}
