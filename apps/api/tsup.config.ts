import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  // De gedeelde code (TypeScript-bron) meebundelen; echte npm-pakketten blijven extern.
  noExternal: ['@rawendos/shared'],
});
