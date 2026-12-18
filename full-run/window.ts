import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { _electron, type Page } from 'playwright-core';
import { expect } from 'vitest';
import { bundle } from '../bundle';
import type { FakeAzureDevOps } from '../fake/index';
import manifest from '../package.json' with { type: 'json' };
import { openScreen } from './screen';

const root = join(import.meta.dirname, '..');

/**
 * The oldest VS Code the extension promises to work in, so that a new release of VS Code cannot fail a run. The weekly
 * run asks for `stable`, the latest release, to find out what such a release breaks.
 */
const vscodeVersion = process.env.FULL_RUN_VSCODE ?? manifest.engines.vscode.replace('^', '');

/** Where a failed run leaves its screenshot. */
const screenshots = join(root, 'test-results');

interface WindowSetup {
  azureDevOps: FakeAzureDevOps;
  /** Where the repository open in the window was cloned from. */
  remoteAddress: string;
}

/** Runs Git in the open repository, as the developer would in a terminal. */
type Git = (...command: string[]) => void;

/**
 * Opens a VS Code window with the extension, the stand-in account and a repository, hands it to the run and closes
 * it afterwards. The developer's own settings, extensions and windows stay out of it.
 */
export async function inWindow(
  { azureDevOps, remoteAddress }: WindowSetup,
  run: (window: Page, git: Git) => Promise<void>,
): Promise<void> {
  const name = expect.getState().currentTestName ?? 'full run';
  const screenshot = join(screenshots, `${name.replaceAll(/\W+/g, '-')}.png`);
  await rm(screenshot, { force: true });
  const screen = await openScreen();
  const directory = await mkdtemp(join(tmpdir(), 'workbench-'));
  const at = (name: string) => join(directory, name);
  try {
    await Promise.all([
      buildExtension('full-run/extension.ts', 'package.json', at('workbench')),
      buildExtension(
        'full-run/standInAccount/extension.ts',
        'full-run/standInAccount/package.json',
        at('standInAccount'),
      ),
      writeSettings(at('user')),
    ]);
    const environment = { ...ownEnvironment(), ...screen.environment };
    const git: Git = (...command) => {
      execFileSync('git', ['-C', at('website'), ...command], { env: environment, stdio: 'pipe' });
    };
    await mkdir(at('website'));
    git('init', '--quiet', '--initial-branch=main');
    git('remote', 'add', 'origin', remoteAddress);
    // Git has no branch before the first commit.
    git(
      '-c',
      'user.name=Mira Holt',
      '-c',
      'user.email=mira@contoso.example',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '--quiet',
      '--allow-empty',
      '--message=Start',
    );

    const vscode = await _electron.launch({
      executablePath: await downloadAndUnzipVSCode({
        version: vscodeVersion,
        cachePath: join(root, '.vscode-test'),
      }),
      args: [
        at('website'),
        `--extensionDevelopmentPath=${at('workbench')}`,
        `--extensionDevelopmentPath=${at('standInAccount')}`,
        // The stand-in account takes the place of VS Code's own Microsoft sign-in.
        '--disable-extension=vscode.microsoft-authentication',
        `--user-data-dir=${at('user')}`,
        `--extensions-dir=${at('extensions')}`,
        '--disable-workspace-trust',
        '--disable-updates',
        '--skip-welcome',
        '--skip-release-notes',
        '--password-store=basic',
        '--no-sandbox',
      ],
      env: {
        ...environment,
        FAKE_AZURE_DEVOPS_ADDRESS: azureDevOps.addresses.address,
        FAKE_AZURE_DEVOPS_IDENTITY_ADDRESS: azureDevOps.addresses.identityAddress,
        STAND_IN_ACCOUNT_TOKEN: azureDevOps.issueToken('Mira Holt'),
      },
    });
    try {
      const window = await vscode.firstWindow();
      try {
        await run(window, git);
      } catch (error) {
        // A window that has crashed has no picture to give; the run's own error matters more.
        await window.screenshot({ path: screenshot }).catch(() => {});
        throw error;
      }
    } finally {
      await vscode.close();
    }
  } finally {
    screen.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Lays an extension out the way it is installed: its manifest, and its code in one file where the manifest says. */
async function buildExtension(entry: string, manifestPath: string, directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await cp(join(root, manifestPath), join(directory, 'package.json'));
  await bundle(join(root, entry), join(directory, 'dist/extension.cjs'));
}

async function writeSettings(userDirectory: string): Promise<void> {
  await mkdir(join(userDirectory, 'User'), { recursive: true });
  await writeFile(
    join(userDirectory, 'User', 'settings.json'),
    JSON.stringify({
      // A dialog of the operating system would be out of the run's reach.
      'window.dialogStyle': 'custom',
      'telemetry.telemetryLevel': 'off',
    }),
  );
}

/**
 * Leaves out what a surrounding VS Code or Git sets for its own processes. The first would change how the new window
 * starts; the second, such as GIT_DIR during a rebase, would lead the run to the developer's own repository.
 */
function ownEnvironment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !/^(VSCODE_|GIT_|ELECTRON_RUN_AS_NODE$)/.test(entry[0]),
    ),
  );
}
