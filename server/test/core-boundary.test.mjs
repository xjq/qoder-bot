import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, access } from 'node:fs/promises';

const server = new URL('../', import.meta.url);
const coreFiles = ['attachments', 'bot-defaults', 'bot-format', 'bot-preview', 'bot-relay-service', 'bot-service', 'cache-shape', 'config-store', 'context-rotation-service', 'context-watermark', 'environment-service', 'errors', 'group-avatar', 'group-prompt', 'group-speakers', 'markdown', 'mcp-catalog', 'mcp-events', 'memory-store-service', 'mcp-service', 'qca-client', 'routine-service', 'runtime', 'session-service', 'skill-service', 'stream', 'sync-service', 'timeline-service', 'validation', 'vault-service'].map(name => `${name}.mjs`);

test('shared core imports only its own modules and has no platform or HTTP objects', async () => {
  for (const name of coreFiles) {
    assert.match(name, /\.mjs$/);
    const text = await readFile(new URL(name, server), 'utf8');
    assert.doesNotMatch(text, /\b(?:Buffer|process|req|res)\b|node:|\b(?:express|electron)\b/, name);
    for (const match of text.matchAll(/(?:from\s+|import\s*\()(['"])([^'"]+)\1/g)) {
      assert.match(match[2], /^\.\/[\w-]+\.mjs$/, `${name}: ${match[2]}`);
      assert.ok(coreFiles.includes(match[2].slice(2)), `${name}: ${match[2]}`);
      await access(new URL(match[2], server));
    }
  }
});

test('server has no old business re-export shells and all adapter imports resolve', async () => {
  for (const name of coreFiles) {
    const text = await readFile(new URL(name, server), 'utf8');
    assert.doesNotMatch(text, /^\s*export\s+(?:\*|\{[^}]*\})\s+from\b/m, name);
  }
  for (const directory of [server, new URL('routes/', server)]) {
    for (const name of (await readdir(directory)).filter(name => name.endsWith('.mjs'))) {
      const file = new URL(name, directory), text = await readFile(file, 'utf8');
      for (const match of text.matchAll(/(?:from\s+|import\s*\()(['"])(\.[^'"]+)\1/g)) await access(new URL(match[2], file));
    }
  }
});
