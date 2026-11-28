import { createServer } from 'node:http';
import { createApp } from './app.mjs';

if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Node.js 24 or newer is required');
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? '4000');
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid listening port');
const app = createApp();
const server = createServer(app);
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await app.locals.shutdown();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
server.once('error', async () => { await app.locals.shutdown(); console.error('Backend could not listen'); process.exitCode = 1; });
server.listen(port, host, () => { console.log(`http://127.0.0.1:${server.address().port}`); });
