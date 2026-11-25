import { createDaemonServer } from './server.js';

const lanFlag = process.argv.includes('--lan');
const daemon = createDaemonServer({
  host: lanFlag ? '0.0.0.0' : undefined,
});

await daemon.start();

const shutdown = async () => {
  console.log('\n[pc-daemon] Shutting down Stockfish pool...');
  await daemon.stop();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
