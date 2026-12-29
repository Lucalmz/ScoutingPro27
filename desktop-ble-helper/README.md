# ScoutingPro27 Desktop BLE Helper

Lightweight Node.js ESM peripheral that advertises the **Unbonded BLE GATT Inbox v1** service (`27570001-2727-4e46-9b27-53503237424c`) on a pit laptop and forwards verified, application-encrypted scouting packages directly into the local Javalin host (`http://127.0.0.1:8080/api/system/ble-inbox/ingest`).

## Security Model
- **Zero OS Bluetooth pairing**: Characteristics expose plain `read` / `write` / `writeWithoutResponse` / `notify` properties with no `secure` flags.
- **Application-layer encryption**: Ephemeral ECDH P-256 + HKDF-SHA256 + AES-256-GCM with 4-digit SAS.
- **Backend enforcement**: Javalin `BleInboxRoutes` strictly enforces loopback-only access, `512 KiB` ceiling, `packetId` deduplication, and mandatory ECDSA P-256 signature & author-key binding checks on every record.

## Usage
```bash
npm install
node src/index.mjs --host http://127.0.0.1:8080 --name "SP27 Host Inbox"
```
To test protocol logic without Bluetooth hardware:
```bash
npm test
node src/index.mjs --invite ABC2345 --mode selftest
```
