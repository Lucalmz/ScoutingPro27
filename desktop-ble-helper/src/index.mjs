import { computeRoomHashPrefix } from './protocol.mjs';
import { fetchLocalEvents } from './javalinClient.mjs';
import { startBlePeripheral } from './blePeripheral.mjs';

function parseArgs(argv) {
  const args = {
    host: 'http://127.0.0.1:8080',
    invite: '',
    name: 'SP27 Host Inbox',
    mode: 'ble'
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--host' && argv[i + 1]) args.host = argv[++i];
    else if (token === '--invite' && argv[i + 1]) args.invite = argv[++i];
    else if (token === '--name' && argv[i + 1]) args.name = argv[++i];
    else if (token === '--mode' && argv[i + 1]) args.mode = argv[++i];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let inviteCode = args.invite.trim().toUpperCase();
  let eventId = '';

  if (!inviteCode) {
    const events = await fetchLocalEvents(args.host);
    if (events.length === 0) {
      throw new Error('No events found on local Javalin host. Create an event first or pass --invite <CODE>.');
    }
    const target = events[0];
    inviteCode = String(target.inviteCode || '').trim().toUpperCase();
    eventId = String(target.id || '');
    console.log(`[BLE Helper] Bound to local event "${target.name}" (${inviteCode})`);
  }

  const roomHashPrefix = computeRoomHashPrefix(inviteCode);
  if (args.mode === 'selftest') {
    console.log(`[BLE Helper] selftest OK: host=${args.host} invite=${inviteCode} room=${roomHashPrefix}`);
    return;
  }

  const peripheral = await startBlePeripheral({
    hostUrl: args.host,
    roomHashPrefix,
    eventId,
    name: args.name
  });

  const shutdown = () => {
    console.log('\n[BLE Helper] Shutting down...');
    peripheral.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[BLE Helper] Fatal:', err.message);
  process.exit(1);
});
