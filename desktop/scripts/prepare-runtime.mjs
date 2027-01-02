import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('Desktop packaging requires Node 24');
const root = fileURLToPath(new URL('../', import.meta.url));
const workspace = fileURLToPath(new URL('../../', import.meta.url));
const web = join(workspace, 'web');
const build = join(root, 'build');
const frontend = join(build, 'frontend');
const business = join(build, 'business');
const electron = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
rmSync(build, { recursive: true, force: true });
mkdirSync(join(business, 'server'), { recursive: true });
cpSync(join(web, 'dist'), frontend, { recursive: true });
cpSync(join(web, 'licenses'), join(frontend, 'licenses'), { recursive: true });
copyFileSync(join(web, 'THIRD_PARTY_NOTICES.txt'), join(frontend, 'THIRD_PARTY_NOTICES.txt'));
for (const name of ['attachments', 'bot-defaults', 'bot-format', 'bot-preview', 'bot-relay-service', 'bot-service', 'cache-shape', 'config-store', 'context-rotation-service', 'context-watermark', 'environment-service', 'errors',
  'group-prompt', 'group-speakers', 'mcp-catalog', 'mcp-events', 'memory-store-service', 'mcp-service', 'qca-client', 'routine-service', 'session-service', 'skill-service', 'sync-service', 'timeline-service', 'runtime', 'stream', 'validation', 'vault-service', 'cache-store']) {
  copyFileSync(join(workspace, 'server', `${name}.mjs`), join(business, 'server', `${name}.mjs`));
}
writeFileSync(join(build, 'manifest.json'), JSON.stringify({ transport: 'ipc', credentialStorage: 'safeStorage', electron,
  platform: process.platform, arch: process.arch, builtWith: process.version }, null, 2) + '\n');
console.log(`Prepared desktop IPC frontend and business modules for Electron ${electron} (${process.platform}/${process.arch})`);
