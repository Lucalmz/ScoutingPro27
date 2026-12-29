import { BLE_GATT_INBOX_UUIDS, BleGattInboxSessionManager } from './protocol.mjs';
import { ingestBlePackage } from './javalinClient.mjs';

function stripDashes(uuid) {
  return uuid.replace(/-/g, '').toLowerCase();
}

/**
 * Starts an unbonded BLE GATT Inbox peripheral using @stoprocent/bleno.
 * Strictly omits `secure` flags so OS pairing/bonding dialogs never trigger.
 */
export async function startBlePeripheral({
  hostUrl,
  roomHashPrefix,
  eventId = '',
  name = 'SP27 Host Inbox',
  logger = console
}) {
  let bleno;
  try {
    const mod = await import('@stoprocent/bleno');
    bleno = mod.default ?? mod;
  } catch {
    throw new Error(
      'Optional dependency @stoprocent/bleno is not installed. Run `npm install` inside desktop-ble-helper/ on a Bluetooth-capable host.'
    );
  }

  let statusNotifyFn = null;
  let lastStatusBuf = Buffer.from(JSON.stringify({ sid: 0, state: 'ready', nextSeq: 0 }), 'utf8');
  let negotiatedMtu = 247;

  const pushStatus = (obj) => {
    lastStatusBuf = Buffer.from(JSON.stringify(obj), 'utf8');
    if (typeof statusNotifyFn === 'function') {
      try {
        statusNotifyFn(lastStatusBuf);
      } catch (err) {
        logger.warn('[BLE Helper] Failed to send status notification:', err.message);
      }
    }
  };

  const sessionManager = new BleGattInboxSessionManager({
    roomHashPrefix,
    name,
    eventId,
    role: 'desktop_host',
    onPacketComplete: async ({ pktId, payloadType, sasCode, plaintextUtf8 }) => {
      if (payloadType !== 'sync_package') {
        return { accepted: 0, dropped: 0 };
      }
      const syncPackage = JSON.parse(plaintextUtf8);
      const receipt = await ingestBlePackage(hostUrl, {
        packetId: pktId,
        payloadType,
        sasCode,
        syncPackage
      });
      logger.log(
        `[BLE Helper] Ingested ${pktId} (SAS ${sasCode}): accepted=${receipt.accepted} dropped=${receipt.dropped}`
      );
      return receipt;
    }
  });

  // 为什么所有特征都故意省略 bleno 的 `secure` 属性：
  // 系统级 SMP 加密要求蓝牙配对弹窗，而赛场离线摆渡采用应用层 ECDH P-256 + AES-256-GCM 端到端加密，
  // 免配对可让任意队伍手机零阻力直投。
  // 为什么必须按 offset 切片并校验越界：
  // INFO JSON 约 220B，在 MTU=23 或 iOS/部分桌面蓝牙栈 185B 下会触发多次 Read Blob 请求。
  let chunkQueue = Promise.resolve();

  const infoChar = new bleno.Characteristic({
    uuid: stripDashes(BLE_GATT_INBOX_UUIDS.infoCharUuid),
    properties: ['read'],
    onReadRequest: (offset, callback) => {
      const buf = Buffer.from(sessionManager.getInfoJson(), 'utf8');
      if (offset > buf.length) {
        callback(bleno.Characteristic.RESULT_INVALID_OFFSET);
        return;
      }
      callback(bleno.Characteristic.RESULT_SUCCESS, buf.subarray(offset));
    }
  });

  const handshakeChar = new bleno.Characteristic({
    uuid: stripDashes(BLE_GATT_INBOX_UUIDS.handshakeCharUuid),
    properties: ['write'],
    onWriteRequest: (data, _offset, _withoutResponse, callback) => {
      const status = sessionManager.handleHandshake(data, negotiatedMtu);
      callback(bleno.Characteristic.RESULT_SUCCESS);
      pushStatus(status);
    }
  });

  const txChunkChar = new bleno.Characteristic({
    uuid: stripDashes(BLE_GATT_INBOX_UUIDS.txChunkCharUuid),
    properties: ['write', 'writeWithoutResponse'],
    onWriteRequest: (data, _offset, withoutResponse, callback) => {
      const snapshot = Buffer.from(data);
      if (!withoutResponse) {
        callback(bleno.Characteristic.RESULT_SUCCESS);
      }
      // 为什么串行化 chunkQueue：
      // 末片会异步 POST 本机 Javalin，若不排队，相邻写入或重传片可能乱序并发进入会话状态机并产生未捕获 rejection。
      chunkQueue = chunkQueue
        .then(async () => {
          const status = await sessionManager.handleChunk(snapshot);
          if (status) pushStatus(status);
        })
        .catch((err) => {
          logger.error('[BLE Helper] Chunk processing error:', err?.message || err);
        });
    }
  });

  const statusChar = new bleno.Characteristic({
    uuid: stripDashes(BLE_GATT_INBOX_UUIDS.statusCharUuid),
    properties: ['read', 'notify'],
    onReadRequest: (offset, callback) => {
      if (offset > lastStatusBuf.length) {
        callback(bleno.Characteristic.RESULT_INVALID_OFFSET);
        return;
      }
      callback(bleno.Characteristic.RESULT_SUCCESS, lastStatusBuf.subarray(offset));
    },
    onSubscribe: (maxValueSize, updateValueCallback) => {
      negotiatedMtu = Math.max(23, Math.min(517, maxValueSize + 3));
      statusNotifyFn = updateValueCallback;
    },
    onUnsubscribe: () => {
      statusNotifyFn = null;
    }
  });

  const primaryService = new bleno.PrimaryService({
    uuid: stripDashes(BLE_GATT_INBOX_UUIDS.serviceUuid),
    characteristics: [infoChar, handshakeChar, txChunkChar, statusChar]
  });

  bleno.on('stateChange', (state) => {
    logger.log(`[BLE Helper] Adapter state: ${state}`);
    if (state === 'poweredOn') {
      bleno.startAdvertising(name, [stripDashes(BLE_GATT_INBOX_UUIDS.serviceUuid)], (err) => {
        if (err) logger.error('[BLE Helper] startAdvertising failed:', err);
        else logger.log(`[BLE Helper] Advertising unbonded BLE GATT Inbox for room=${roomHashPrefix}`);
      });
    } else {
      bleno.stopAdvertising();
    }
  });

  bleno.on('advertisingStart', (err) => {
    if (!err) {
      bleno.setServices([primaryService], (svcErr) => {
        if (svcErr) logger.error('[BLE Helper] setServices failed:', svcErr);
      });
    }
  });

  return {
    stop: () => {
      try {
        bleno.stopAdvertising();
        bleno.disconnect();
      } catch {}
    }
  };
}
