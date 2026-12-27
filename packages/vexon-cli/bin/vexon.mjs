#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.title = 'vexon';
process.env.PI_CODING_AGENT = 'true';
if (!process.env.PI_PACKAGE_DIR) {
  process.env.PI_PACKAGE_DIR = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
}

import('../dist/index.mjs')
  .then(({ runCli }) => runCli(process.argv.slice(2)))
  .then(
    (code) => {
      if (typeof code === 'number' && code !== 0) {
        process.exit(code);
      }
    },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
