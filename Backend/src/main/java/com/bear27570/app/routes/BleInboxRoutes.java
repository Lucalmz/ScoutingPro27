package com.bear27570.app.routes;

import com.bear27570.app.dao.EventDao;
import com.bear27570.app.dao.RecordDao;
import com.bear27570.app.dao.UserDao;
import com.bear27570.app.model.ScoutingEvent;
import com.bear27570.app.model.ScoutingRecord;
import com.bear27570.app.service.CrdtProjectionService;
import com.bear27570.app.util.DbUtil;
import com.bear27570.app.util.EcdsaRecordVerifier;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.javalin.config.RoutesConfig;
import io.javalin.http.Context;
import org.jdbi.v3.core.Jdbi;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;

/**
 * Loopback-only HTTP bridge for the Desktop BLE GATT Inbox helper (`desktop-ble-helper/`).
 * Security boundary:
 * 1. Strictly rejects non-loopback socket addresses (ignores spoofable X-Forwarded-For).
 * 2. Enforces 512 KiB request ceiling, bounded packetId deduplication, and mandatory
 *    ECDSA P-256 + key-binding verification (`callerUserId = ""`) on every record.
 * 3. Projects optional CRDT snapshots strictly with `isHost = false` so Host-only
 *    configuration tables and `hostEpoch` cannot be altered over unbonded BLE drops.
 */
public class BleInboxRoutes {

    public static final String SERVICE_UUID = "27570001-2727-4e46-9b27-53503237424c";
    public static final String TOPIC_HASH_SUFFIX = "-scoutingpro27";
    public static final int MAX_BODY_BYTES = 512 * 1024;
    private static final int MAX_DEDUPE_ENTRIES = 1024;
    private static final long DEDUPE_TTL_MS = 15 * 60_000L;
    private static final int MAX_RECENT_RECEIPTS = 20;

    public record ReceiptEntry(
            String packetId,
            String eventId,
            String senderName,
            String sasCode,
            int accepted,
            int dropped,
            long receivedAt
    ) {}

    private final Jdbi jdbi;
    private final Gson gson;
    private final CrdtProjectionService projectionService;
    private final Function<Context, String> remoteAddrResolver;

    private final Map<String, Long> seenPackets = new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Long> eldest) {
            return size() > MAX_DEDUPE_ENTRIES;
        }
    };
    private final Deque<ReceiptEntry> recentReceipts = new ArrayDeque<>();

    public BleInboxRoutes(Jdbi jdbi, Gson gson) {
        this(jdbi, gson, ctx -> ctx.req().getRemoteAddr());
    }

    BleInboxRoutes(Jdbi jdbi, Gson gson, Function<Context, String> remoteAddrResolver) {
        this.jdbi = jdbi;
        this.gson = gson;
        this.projectionService = new CrdtProjectionService(jdbi, gson);
        this.remoteAddrResolver = remoteAddrResolver != null ? remoteAddrResolver : (ctx -> ctx.req().getRemoteAddr());
    }

    public static String computeRoomHashPrefix(String inviteCode) {
        String normalized = (inviteCode == null ? "" : inviteCode.trim().toUpperCase(Locale.ROOT)) + TOPIC_HASH_SUFFIX;
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(normalized.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest).substring(0, 16);
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private boolean requireLoopback(Context ctx) {
        // 为什么只信任底层 socket remoteAddr 而忽略 X-Forwarded-For：
        // /api/system/ble-inbox/* 仅面向本机桌面 BLE Helper 直连，若信任代理头会导致局域网设备伪造 127.0.0.1 绕过鉴权。
        String remoteAddr = remoteAddrResolver.apply(ctx);
        if (!SystemRoutes.isLoopbackAddress(remoteAddr)) {
            ctx.status(403)
                    .contentType("application/json")
                    .result("{\"error\":\"BLE inbox is restricted to local host loopback\"}");
            return false;
        }
        return true;
    }

    private synchronized boolean isDuplicatePacket(String packetId) {
        if (packetId == null || packetId.isBlank()) {
            return false;
        }
        long now = System.currentTimeMillis();
        Long ts = seenPackets.get(packetId);
        return ts != null && (now - ts) >= 0 && (now - ts) <= DEDUPE_TTL_MS;
    }

    private synchronized void markPacketProcessed(String packetId) {
        if (packetId == null || packetId.isBlank()) {
            return;
        }
        seenPackets.put(packetId, System.currentTimeMillis());
    }

    private synchronized void recordReceipt(ReceiptEntry entry) {
        recentReceipts.addFirst(entry);
        while (recentReceipts.size() > MAX_RECENT_RECEIPTS) {
            recentReceipts.removeLast();
        }
    }

    private synchronized List<ReceiptEntry> snapshotReceipts() {
        return new ArrayList<>(recentReceipts);
    }

    public void register(RoutesConfig routes) {
        routes.get("/api/system/ble-inbox/events", ctx -> {
            if (!requireLoopback(ctx)) return;
            List<Map<String, Object>> eventList = jdbi.withHandle(handle ->
                    handle.createQuery("SELECT id, name, invite_code, host_id FROM events ORDER BY name ASC")
                            .map((rs, c) -> {
                                String inviteCode = rs.getString("invite_code");
                                Map<String, Object> item = new LinkedHashMap<>();
                                item.put("id", rs.getString("id"));
                                item.put("name", rs.getString("name"));
                                item.put("inviteCode", inviteCode);
                                item.put("hostId", rs.getString("host_id"));
                                item.put("roomHashPrefix", computeRoomHashPrefix(inviteCode));
                                return item;
                            })
                            .list()
            );
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("events", eventList);
            ctx.status(200).contentType("application/json").result(gson.toJson(out));
        });

        routes.get("/api/system/ble-inbox/status", ctx -> {
            if (!requireLoopback(ctx)) return;
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("enabled", true);
            out.put("serviceUuid", SERVICE_UUID);
            out.put("recentReceipts", snapshotReceipts());
            ctx.status(200).contentType("application/json").result(gson.toJson(out));
        });

        routes.post("/api/system/ble-inbox/ingest", ctx -> {
            if (!requireLoopback(ctx)) return;
            byte[] rawBytes = ctx.bodyAsBytes();
            if (rawBytes.length > MAX_BODY_BYTES) {
                ctx.status(413)
                        .contentType("application/json")
                        .result("{\"error\":\"BLE inbox payload exceeds 512 KiB limit\"}");
                return;
            }

            JsonObject envelope;
            try {
                JsonElement parsed = JsonParser.parseString(new String(rawBytes, StandardCharsets.UTF_8));
                if (parsed == null || !parsed.isJsonObject()) {
                    ctx.status(400).contentType("application/json").result("{\"error\":\"Invalid JSON body\"}");
                    return;
                }
                envelope = parsed.getAsJsonObject();
            } catch (Exception e) {
                ctx.status(400).contentType("application/json").result("{\"error\":\"Invalid JSON body\"}");
                return;
            }

            String packetId = optString(envelope, "packetId");
            String sasCode = optString(envelope, "sasCode");
            if (isDuplicatePacket(packetId)) {
                Map<String, Object> dup = new LinkedHashMap<>();
                dup.put("ok", true);
                dup.put("duplicate", true);
                dup.put("packetId", packetId);
                dup.put("accepted", 0);
                dup.put("dropped", 0);
                ctx.status(200).contentType("application/json").result(gson.toJson(dup));
                return;
            }

            JsonElement pkgEl = envelope.get("syncPackage");
            if (pkgEl == null || !pkgEl.isJsonObject()) {
                ctx.status(400).contentType("application/json").result("{\"error\":\"syncPackage object is required\"}");
                return;
            }
            JsonObject pkg = pkgEl.getAsJsonObject();
            String format = optString(pkg, "format");
            int version = optInt(pkg, "version", 0);
            String eventId = optString(pkg, "eventId");
            if (!"SCOUTING_PRO_27_SYNC".equals(format) || version != 1 || eventId.isBlank()) {
                ctx.status(400)
                        .contentType("application/json")
                        .result("{\"error\":\"Unsupported syncPackage format, version, or missing eventId\"}");
                return;
            }

            ScoutingEvent targetEvent = jdbi.withExtension(EventDao.class, dao -> dao.findById(eventId));
            if (targetEvent == null) {
                ctx.status(404).contentType("application/json").result("{\"error\":\"Target event not found\"}");
                return;
            }

            JsonObject senderObj = pkg.has("sender") && pkg.get("sender").isJsonObject()
                    ? pkg.getAsJsonObject("sender")
                    : new JsonObject();
            String senderUserId = optString(senderObj, "userId");
            String senderName = optString(senderObj, "username");
            if (senderName.isBlank()) senderName = "BLE Scout";

            JsonObject payloadObj = pkg.has("payload") && pkg.get("payload").isJsonObject()
                    ? pkg.getAsJsonObject("payload")
                    : new JsonObject();

            List<ScoutingRecord> incomingRecords = new ArrayList<>();
            List<String> droppedRecordIds = new ArrayList<>();
            Map<String, String> droppedReasons = new LinkedHashMap<>();

            if (payloadObj.has("records") && payloadObj.get("records").isJsonArray()) {
                for (JsonElement recEl : payloadObj.getAsJsonArray("records")) {
                    if (recEl == null || !recEl.isJsonObject()) continue;
                    try {
                        ScoutingRecord rec = gson.fromJson(recEl, ScoutingRecord.class);
                        if (rec != null) {
                            incomingRecords.add(rec);
                        }
                    } catch (Exception ex) {
                        String badId = optString(recEl.getAsJsonObject(), "id");
                        droppedRecordIds.add(badId.isBlank() ? "malformed_record" : badId);
                        droppedReasons.put(badId.isBlank() ? "malformed_record" : badId, "Malformed record JSON");
                    }
                }
            }
            incomingRecords.sort(Comparator.comparing(r -> r.getId() != null ? r.getId() : ""));

            int[] counts = new int[1]; // acceptedCount
            Set<String> verifiedScoutIds = new HashSet<>();
            synchronized (DbUtil.RECORD_WRITE_LOCK) {
                DbUtil.withDeadlockRetry(() -> jdbi.useTransaction(handle -> {
                    EventDao eventDao = handle.attach(EventDao.class);
                    RecordDao recordDao = handle.attach(RecordDao.class);
                    UserDao userDao = handle.attach(UserDao.class);
                    EcdsaRecordVerifier.KeyBindings bindings =
                            EcdsaRecordVerifier.loadTrustedKeyBindings(handle, eventId, targetEvent.getHostId());

                    for (ScoutingRecord r : incomingRecords) {
                        String rid = r.getId() == null ? "" : r.getId().trim();
                        if (rid.isBlank()) {
                            droppedRecordIds.add("missing_id");
                            droppedReasons.put("missing_id", "Record missing id");
                            continue;
                        }
                        if (r.getScoutId() == null || r.getScoutId().isBlank()) {
                            droppedRecordIds.add(rid);
                            droppedReasons.put(rid, "Record missing scoutId");
                            continue;
                        }
                        if (r.getEventId() != null && !r.getEventId().isBlank() && !Objects.equals(r.getEventId(), eventId)) {
                            droppedRecordIds.add(rid);
                            droppedReasons.put(rid, "Cross-event record rejected");
                            continue;
                        }
                        r.setEventId(eventId);
                        if (r.getMatchNumber() <= 0 || r.getTeamNumber() <= 0) {
                            droppedRecordIds.add(rid);
                            droppedReasons.put(rid, "Invalid matchNumber or teamNumber");
                            continue;
                        }
                        ScoutingRecord existing = recordDao.findById(rid);
                        if (existing != null && !Objects.equals(existing.getEventId(), eventId)) {
                            droppedRecordIds.add(rid);
                            droppedReasons.put(rid, "Record ID belongs to another event");
                            continue;
                        }
                        // 为什么强制传入空 callerUserId：免配对 BLE 通道无 JWT 会话，
                        // 强制走非 Host 签名验签与作者公钥绑定校验，防止伪造发送方身份冒用特权绕过 ECDSA 校验。
                        EcdsaRecordVerifier.AuthResult auth = EcdsaRecordVerifier.verifyNonHostPeerRecordAuthorization(
                                handle, eventId, targetEvent.getHostId(), "", r, existing, bindings);
                        if (!auth.allowed()) {
                            droppedRecordIds.add(rid);
                            droppedReasons.put(rid, auth.rejectReason());
                            continue;
                        }
                        if (r.getScoutName() == null || r.getScoutName().isBlank()) {
                            r.setScoutName(existing != null && existing.getScoutName() != null
                                    ? existing.getScoutName()
                                    : r.getScoutId());
                        }
                        userDao.ensureScoutUserPlaceholder(r.getScoutId(), r.getScoutName());
                        eventDao.joinEvent(eventId, r.getScoutId());
                        r.setCreatedAt(DbUtil.normalizeIsoTimestampToLocalSql(r.getCreatedAt()));
                        r.setUpdatedAt(DbUtil.normalizeIsoTimestampToLocalSql(r.getUpdatedAt()));
                        r.setSyncStatus("SYNCED");
                        recordDao.upsert(r);
                        verifiedScoutIds.add(r.getScoutId());
                        counts[0]++;
                    }
                }));
            }

            boolean crdtSaved = false;
            JsonElement crdtEl = payloadObj.get("crdtSnapshot");
            if (crdtEl != null && crdtEl.isJsonArray()) {
                // 为什么绝不信任未签名的 pkg.sender.userId：
                // 只有本数据包内至少有一条记录通过 ECDSA 验签的 scoutId，才证明持有对应私钥，
                // 否则降级为 callerUserId = ""，阻止攻击者借冒充他人 userId 覆盖或删除他人 pit 记录、标签或无签名行。
                String effectiveCallerUserId = (!senderUserId.isBlank() && verifiedScoutIds.contains(senderUserId))
                        ? senderUserId
                        : "";
                CrdtProjectionService.SaveResult saveRes = projectionService.saveAndProject(
                        eventId,
                        effectiveCallerUserId,
                        false,
                        1,
                        0L,
                        crdtEl,
                        Collections.emptyMap(),
                        false
                );
                crdtSaved = saveRes.saved();
            }

            markPacketProcessed(packetId);
            recordReceipt(new ReceiptEntry(
                    packetId,
                    eventId,
                    senderName,
                    sasCode,
                    counts[0],
                    droppedRecordIds.size(),
                    System.currentTimeMillis()
            ));

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("ok", true);
            out.put("duplicate", false);
            out.put("eventId", eventId);
            out.put("packetId", packetId);
            out.put("accepted", counts[0]);
            out.put("dropped", droppedRecordIds.size());
            out.put("droppedRecordIds", droppedRecordIds);
            out.put("droppedReasons", droppedReasons);
            out.put("crdtSaved", crdtSaved);
            ctx.status(200).contentType("application/json").result(gson.toJson(out));
        });
    }

    private static String optString(JsonObject obj, String key) {
        if (obj == null || !obj.has(key) || obj.get(key).isJsonNull()) return "";
        try {
            return obj.get(key).getAsString();
        } catch (Exception e) {
            return "";
        }
    }

    private static int optInt(JsonObject obj, String key, int fallback) {
        if (obj == null || !obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsInt();
        } catch (Exception e) {
            return fallback;
        }
    }
}
