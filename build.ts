import { build } from 'esbuild';

/** Puts an extension into the one file VS Code loads. The full runs build theirs here too, so they test what is published. */
export async function bundle(entry: string, outfile: string): Promise<void> {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['vscode'],
    logLevel: 'warning',
  });
}

if (import.meta.main) await bundle('src/vscode/extension.ts', 'dist/extension.cjs');
