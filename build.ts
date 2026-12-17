import { bundle } from './bundle.ts';

await bundle('src/vscode/extension.ts', 'dist/extension.cjs');
