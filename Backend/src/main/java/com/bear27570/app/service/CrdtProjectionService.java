package com.bear27570.app.service;

import com.bear27570.app.model.PitScoutingRecord;
import com.bear27570.app.model.ScoutingRecord;
import com.bear27570.app.routes.PitScoutRoutes;
import com.bear27570.app.util.DbUtil;
import com.bear27570.app.util.EcdsaRecordVerifier;
import com.bear27570.app.util.FormulaValidator;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.jdbi.v3.core.Handle;
import org.jdbi.v3.core.Jdbi;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

/**
 * Persists TinyBase MergeableStore snapshots (`event_crdt_state`) and performs
 * transactional, incremental dirty-row projection into relational H2 tables
 * (`pit_scouting_records`, `team_tags`, `event_custom_fields`, `match_schedules`,
 * `scout_assignments`, `scouting_records`).
 */
public class CrdtProjectionService {

    public record LoadResult(
            boolean exists,
            String eventId,
            int hostEpoch,
            long snapshotRevision,
            JsonElement snapshot,
            String updatedAt
    ) {}

    public record SaveResult(
            boolean saved,
            boolean stale,
            boolean forbidden,
            String reason,
            String eventId,
            int hostEpoch,
            long snapshotRevision,
            Map<String, Integer> projectedCounts,
            boolean merged
    ) {
        public SaveResult(
                boolean saved,
                boolean stale,
                boolean forbidden,
                String reason,
                String eventId,
                int hostEpoch,
                long snapshotRevision,
                Map<String, Integer> projectedCounts
        ) {
            this(saved, stale, forbidden, reason, eventId, hostEpoch, snapshotRevision, projectedCounts, false);
        }

        public SaveResult(
                boolean saved,
                boolean stale,
                String reason,
                String eventId,
                int hostEpoch,
                long snapshotRevision,
                Map<String, Integer> projectedCounts
        ) {
            this(saved, stale, false, reason, eventId, hostEpoch, snapshotRevision, projectedCounts, false);
        }
    }

    private static final String TINYBASE_HLC_ALPHABET =
            "-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";
    private static final Set<String> ATOMIC_SIGNED_ROW_TABLES =
            Set.of("scouting_records", "member_identities");

    private record ExistingStateMeta(int hostEpoch, long snapshotRevision, String crdtSnapshotJson) {}

    private record MutableTableHandle(JsonArray tablesStamp, JsonArray tableStamp, JsonObject rowsObj) {}

    private record NonHostSanitizeResult(Set<String> rejectedRowIds, boolean snapshotMutated) {}

    private final Jdbi jdbi;
    private final Gson gson;

    public CrdtProjectionService(Jdbi jdbi, Gson gson) {
        this.jdbi = jdbi;
        this.gson = gson;
    }

    /**
     * Idempotently ensures CRDT snapshot & signature columns exist when upgrading
     * an existing local development H2 database whose Flyway history recorded prior V8.
     */
    public static void ensureCrdtSchema(Jdbi jdbi) {
        jdbi.useHandle(handle -> {
            handle.execute("ALTER TABLE events ADD COLUMN IF NOT EXISTS turn_config_encrypted TEXT");
            handle.execute("""
                    CREATE TABLE IF NOT EXISTS event_crdt_state (
                        event_id           VARCHAR(2048) PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
                        host_epoch         INT           NOT NULL DEFAULT 1,
                        snapshot_revision  BIGINT        NOT NULL DEFAULT 0,
                        crdt_snapshot_json CLOB          NOT NULL,
                        updated_at         TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
                    )
                    """);
            handle.execute("ALTER TABLE scouting_records ADD COLUMN IF NOT EXISTS author_pub_key VARCHAR(256)");
            handle.execute("ALTER TABLE scouting_records ADD COLUMN IF NOT EXISTS author_sig     VARCHAR(256)");
            handle.execute("ALTER TABLE scouting_records ADD COLUMN IF NOT EXISTS host_sig       VARCHAR(256)");
            handle.execute("ALTER TABLE event_custom_fields ADD COLUMN IF NOT EXISTS description       VARCHAR(300)");
            handle.execute("ALTER TABLE event_custom_fields ADD COLUMN IF NOT EXISTS config_json       TEXT");
            handle.execute("ALTER TABLE event_custom_fields ADD COLUMN IF NOT EXISTS formula_expr      TEXT");
            handle.execute("ALTER TABLE event_custom_fields ADD COLUMN IF NOT EXISTS aggregation_mode  VARCHAR(30) DEFAULT 'avg'");
            handle.execute("ALTER TABLE event_custom_fields ADD COLUMN IF NOT EXISTS display_format    VARCHAR(30) DEFAULT 'number'");
            handle.execute("ALTER TABLE event_custom_fields ADD COLUMN IF NOT EXISTS dependencies_json TEXT");
            handle.execute("ALTER TABLE match_schedules ADD COLUMN IF NOT EXISTS series INT NOT NULL DEFAULT 0");
            handle.execute("ALTER TABLE match_schedules ADD COLUMN IF NOT EXISTS description VARCHAR(120)");
            handle.execute("ALTER TABLE scout_assignments ADD COLUMN IF NOT EXISTS series INT NOT NULL DEFAULT 0");
        });
    }

    public LoadResult loadState(String eventId) {
        return jdbi.withHandle(handle -> handle.createQuery(
                        "SELECT host_epoch, snapshot_revision, crdt_snapshot_json, updated_at " +
                        "FROM event_crdt_state WHERE event_id = :eventId")
                .bind("eventId", eventId)
                .map((rs, ctx) -> {
                    String json = rs.getString("crdt_snapshot_json");
                    JsonElement parsed = (json != null && !json.isBlank()) ? JsonParser.parseString(json) : null;
                    return new LoadResult(
                            true,
                            eventId,
                            rs.getInt("host_epoch"),
                            rs.getLong("snapshot_revision"),
                            parsed,
                            rs.getString("updated_at")
                    );
                })
                .findFirst()
                .orElse(new LoadResult(false, eventId, 1, 0L, null, null)));
    }

    public SaveResult saveAndProject(
            String eventId,
            int hostEpoch,
            long snapshotRevision,
            JsonElement snapshotEl,
            Map<String, List<String>> dirtyRows,
            boolean fullProjection
    ) throws Exception {
        return saveAndProject(eventId, null, true, hostEpoch, snapshotRevision, snapshotEl, dirtyRows, fullProjection);
    }

    public SaveResult saveAndProject(
            String eventId,
            String callerUserId,
            boolean isHost,
            int hostEpoch,
            long snapshotRevision,
            JsonElement snapshotEl,
            Map<String, List<String>> dirtyRows,
            boolean fullProjection
    ) throws Exception {
        if (snapshotEl == null || !snapshotEl.isJsonArray()) {
            throw new IllegalArgumentException("CRDT snapshot must be a TinyBase MergeableContent JSON array");
        }

        synchronized (DbUtil.RECORD_WRITE_LOCK) {
            return DbUtil.withDeadlockRetry(() -> jdbi.inTransaction(handle -> {
                ExistingStateMeta existing = handle.createQuery(
                                "SELECT host_epoch, snapshot_revision, crdt_snapshot_json FROM event_crdt_state WHERE event_id = :eventId")
                        .bind("eventId", eventId)
                        .map((rs, ctx) -> new ExistingStateMeta(
                                rs.getInt("host_epoch"),
                                rs.getLong("snapshot_revision"),
                                rs.getString("crdt_snapshot_json")
                        ))
                        .findFirst()
                        .orElse(null);

                int requestedEpoch = Math.max(1, hostEpoch);
                String eventHostId = queryEventHostId(handle, eventId);
                // 为什么使用 hostIsRegisteredLocalUser 区分权威主库与冷备副本：
                // external-sync 引入的赛事 host_id 为无密码占位符（本机并非该赛事权威 Host），
                // 必须豁免非 Host 纪元与只读表限制，才能让备机在 P2P Host Takeover 后正常镜像高 hostEpoch 快照；
                // 一旦 host_id 在本机是已设密注册账号，则视为权威 Host 主库，严格锁死 hostEpoch 抬升与配置表。
                boolean hostIsRegisteredLocalUser = isRegisteredUserWithPassword(handle, eventHostId);
                int currentEpoch = existing != null ? existing.hostEpoch() : 1;
                if (!isHost && hostIsRegisteredLocalUser && requestedEpoch > currentEpoch) {
                    return new SaveResult(
                            false,
                            false,
                            true,
                            "Only the event host can advance hostEpoch",
                            eventId,
                            currentEpoch,
                            existing != null ? existing.snapshotRevision() : 0L,
                            Map.of()
                    );
                }

                if (existing != null) {
                    if (requestedEpoch < existing.hostEpoch()) {
                        return new SaveResult(
                                false,
                                true,
                                false,
                                "stale_epoch",
                                eventId,
                                existing.hostEpoch(),
                                existing.snapshotRevision(),
                                Map.of()
                        );
                    }
                    // 为什么有意放行 snapshotRevision == 0 与同修订号并发 PUT（仅 < 时返回 409）：
                    // - snapshotRevision == 0 兼容无版本引导写入与纪元跃迁调用方；
                    // - 同修订号并发写入会在下方经 mergeTinyBaseSnapshotsByHlc 自动按 HLC 合并并推进 revision，
                    //   并返回 merged = true 提醒前端异步回拉，避免多端同时保存互相报错。
                    if (requestedEpoch == existing.hostEpoch()
                            && snapshotRevision > 0
                            && snapshotRevision < existing.snapshotRevision()) {
                        return new SaveResult(
                                false,
                                true,
                                false,
                                "stale_revision",
                                eventId,
                                existing.hostEpoch(),
                                existing.snapshotRevision(),
                                Map.of()
                        );
                    }
                }

                int effectiveEpoch = existing != null ? Math.max(requestedEpoch, existing.hostEpoch()) : requestedEpoch;
                boolean concurrentSameRev = existing != null
                        && requestedEpoch == existing.hostEpoch()
                        && snapshotRevision > 0
                        && snapshotRevision == existing.snapshotRevision();
                long effectiveRev;
                if (existing != null && requestedEpoch > existing.hostEpoch()) {
                    effectiveRev = Math.max(snapshotRevision, existing.snapshotRevision() + 1);
                } else if (concurrentSameRev) {
                    effectiveRev = existing.snapshotRevision() + 1;
                } else if (existing != null) {
                    effectiveRev = Math.max(snapshotRevision, existing.snapshotRevision());
                } else {
                    effectiveRev = Math.max(1L, snapshotRevision);
                }

                JsonElement previousSnapshotEl = parseNullableJsonArray(existing != null ? existing.crdtSnapshotJson() : null);
                JsonElement persistedSnapshotEl = snapshotEl.deepCopy();
                Set<String> rejectedScoutingRowIds = Collections.emptySet();
                Set<String> rejectedTagRowIds = Collections.emptySet();
                Set<String> rejectedPitRowIds = Collections.emptySet();
                boolean enforceAuthoritativeNonHostGuards = !isHost && hostIsRegisteredLocalUser;
                if (!isHost) {
                    sanitizeNonHostMemberIdentities(
                            handle, eventId, callerUserId, persistedSnapshotEl, previousSnapshotEl);
                    NonHostSanitizeResult sanitizeResult = sanitizeNonHostScoutingSnapshot(
                            handle, eventId, callerUserId, persistedSnapshotEl, previousSnapshotEl);
                    rejectedScoutingRowIds = sanitizeResult.rejectedRowIds();

                    if (enforceAuthoritativeNonHostGuards) {
                        sanitizeNonHostReadOnlyTable(persistedSnapshotEl, previousSnapshotEl, "custom_fields");
                        sanitizeNonHostReadOnlyTable(persistedSnapshotEl, previousSnapshotEl, "schedules");
                        sanitizeNonHostReadOnlyTable(persistedSnapshotEl, previousSnapshotEl, "assignments");
                        rejectedTagRowIds = sanitizeNonHostTeamTags(
                                handle, eventId, callerUserId, persistedSnapshotEl, previousSnapshotEl);
                        rejectedPitRowIds = sanitizeNonHostPitDeletes(
                                handle, eventId, callerUserId, persistedSnapshotEl, previousSnapshotEl);
                    }
                }

                // Merge server-persisted state by HLC (atomic rows for signed tables, cell-level for
                // collaborative tables) so concurrent clients or delta keepalive flushes never wipe
                // sibling rows/cells written by other devices.
                boolean mergedFromPrevious = previousSnapshotEl != null
                        && mergeTinyBaseSnapshotsByHlc(persistedSnapshotEl, previousSnapshotEl);
                boolean didMerge = concurrentSameRev || mergedFromPrevious;

                boolean noDirtyMap = dirtyRows == null || dirtyRows.isEmpty();
                boolean projectAll = fullProjection || (existing == null && noDirtyMap);

                // Validate and project scouting_records before overwriting event_crdt_state so
                // key-binding verification reads previously persisted trusted state.
                int projectedScoutingCount = projectScoutingRecords(
                        handle, eventId, callerUserId, isHost, persistedSnapshotEl, dirtyRows, projectAll, rejectedScoutingRowIds);

                sanitizePitBoxTables(eventId, persistedSnapshotEl);

                final String snapshotJson = gson.toJson(persistedSnapshotEl);
                handle.createUpdate("""
                        MERGE INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json, updated_at)
                        KEY (event_id)
                        VALUES (:eventId, :hostEpoch, :snapshotRevision, :snapshotJson, CURRENT_TIMESTAMP)
                        """)
                        .bind("eventId", eventId)
                        .bind("hostEpoch", effectiveEpoch)
                        .bind("snapshotRevision", effectiveRev)
                        .bind("snapshotJson", snapshotJson)
                        .execute();

                Map<String, Integer> counts = new LinkedHashMap<>();
                counts.put("pit_records", projectPitAndPhotos(handle, eventId, persistedSnapshotEl, dirtyRows, projectAll, rejectedPitRowIds));
                counts.put("team_tags", projectTeamTags(handle, eventId, callerUserId, enforceAuthoritativeNonHostGuards, persistedSnapshotEl, dirtyRows, projectAll, rejectedTagRowIds));
                if (enforceAuthoritativeNonHostGuards) {
                    counts.put("custom_fields", 0);
                    counts.put("schedules", 0);
                    counts.put("assignments", 0);
                } else {
                    counts.put("custom_fields", projectCustomFields(handle, eventId, persistedSnapshotEl, dirtyRows, projectAll));
                    counts.put("schedules", projectSchedules(handle, eventId, persistedSnapshotEl, dirtyRows, projectAll));
                    counts.put("assignments", projectAssignments(handle, eventId, persistedSnapshotEl, dirtyRows, projectAll));
                }
                counts.put("scouting_records", projectedScoutingCount);

                return new SaveResult(true, false, false, null, eventId, effectiveEpoch, effectiveRev, counts, didMerge);
            }));
        }
    }

    private static JsonElement parseNullableJsonArray(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            JsonElement parsed = JsonParser.parseString(json);
            return parsed != null && parsed.isJsonArray() ? parsed : null;
        } catch (Exception e) {
            return null;
        }
    }

    static boolean isValidTinyBaseHlc(String hlc) {
        if (hlc == null || hlc.length() != 16) {
            return false;
        }
        for (int i = 0; i < 16; i++) {
            if (TINYBASE_HLC_ALPHABET.indexOf(hlc.charAt(i)) < 0) {
                return false;
            }
        }
        return true;
    }

    static long decodeTinyBaseHlcTime(String hlc) {
        if (!isValidTinyBaseHlc(hlc)) {
            return 0L;
        }
        long logicalTime = 0L;
        for (int i = 0; i < 7; i++) {
            logicalTime = (logicalTime << 6) | TINYBASE_HLC_ALPHABET.indexOf(hlc.charAt(i));
        }
        return logicalTime;
    }

    static String encodeTinyBaseHlc(long logicalTime42, int counter24, String client5) {
        StringBuilder sb = new StringBuilder(16);
        long t = Math.max(0L, logicalTime42);
        for (int shift = 36; shift >= 0; shift -= 6) {
            sb.append(TINYBASE_HLC_ALPHABET.charAt((int) ((t >>> shift) & 0x3FL)));
        }
        int c = Math.max(0, counter24) & 0xFFFFFF;
        for (int shift = 18; shift >= 0; shift -= 6) {
            sb.append(TINYBASE_HLC_ALPHABET.charAt((c >>> shift) & 0x3F));
        }
        String rawClient = (client5 != null && !client5.isEmpty()) ? client5 : "srvH2";
        for (int i = 0; i < 5; i++) {
            char ch = i < rawClient.length() ? rawClient.charAt(i) : '0';
            if (TINYBASE_HLC_ALPHABET.indexOf(ch) < 0) {
                ch = '0';
            }
            sb.append(ch);
        }
        return sb.toString();
    }

    private static long maxExistingHlcPt(JsonElement node, int depth) {
        if (node == null || !node.isJsonArray()) return 0L;
        JsonArray arr = node.getAsJsonArray();
        long max = 0L;
        if (arr.size() >= 2 && arr.get(1).isJsonPrimitive() && arr.get(1).getAsJsonPrimitive().isString()) {
            long pt = decodeTinyBaseHlcTime(arr.get(1).getAsString());
            if (pt > max) max = pt;
        }
        if (depth <= 0 || arr.size() < 1 || !arr.get(0).isJsonObject()) {
            return max;
        }
        for (Map.Entry<String, JsonElement> entry : arr.get(0).getAsJsonObject().entrySet()) {
            long childMax = maxExistingHlcPt(entry.getValue(), depth - 1);
            if (childMax > max) max = childMax;
        }
        return max;
    }

    private static String nextServerHlcAfter(JsonElement snapshotEl, int seqOffset) {
        long now = System.currentTimeMillis();
        long maxExistingPt = 0L;
        if (snapshotEl != null && snapshotEl.isJsonArray()) {
            JsonArray root = snapshotEl.getAsJsonArray();
            if (root.size() >= 1) {
                maxExistingPt = maxExistingHlcPt(root.get(0), 3);
            }
        }
        long clampedNext = Math.min(now + 60_000L, maxExistingPt + 1L);
        long safePt = Math.max(now, clampedNext);
        return encodeTinyBaseHlc(safePt, Math.max(0, seqOffset), "srvH2");
    }

    /**
     * Compares two cell/row HLC strings. Returning >= 0 favors incoming so legacy static HLC test
     * fixtures (e.g. "HLC1" or identical stamps) preserve existing overwrite semantics on ties.
     */
    private static int compareHlcStrings(String incomingHlc, String prevHlc) {
        String inc = incomingHlc != null ? incomingHlc : "";
        String prev = prevHlc != null ? prevHlc : "";
        if (Objects.equals(inc, prev)) {
            return 0;
        }
        boolean incValid = isValidTinyBaseHlc(inc);
        boolean prevValid = isValidTinyBaseHlc(prev);
        if (incValid && prevValid) {
            return inc.compareTo(prev);
        }
        if (incValid) {
            return 1;
        }
        if (prevValid) {
            return -1;
        }
        // 为什么平局或双方都缺少有效 TinyBase HLC 时返回 0（由调用方 >= 0 判入站胜出）：
        // 兼容早期测试夹具或空串 "" HLC 快照，避免无时间戳更新在服务端合并时被永久卡死丢弃。
        return 0;
    }

    private static String extractStampHlc(JsonElement stampEl) {
        if (stampEl == null || !stampEl.isJsonArray()) return "";
        JsonArray arr = stampEl.getAsJsonArray();
        if (arr.size() >= 2 && arr.get(1).isJsonPrimitive() && arr.get(1).getAsJsonPrimitive().isString()) {
            return arr.get(1).getAsString();
        }
        return "";
    }

    private static String extractRowMaxHlc(JsonElement rowStampEl) {
        String best = extractStampHlc(rowStampEl);
        if (rowStampEl == null || !rowStampEl.isJsonArray()) return best;
        JsonArray rowArr = rowStampEl.getAsJsonArray();
        if (rowArr.size() < 1 || !rowArr.get(0).isJsonObject()) return best;
        for (Map.Entry<String, JsonElement> entry : rowArr.get(0).getAsJsonObject().entrySet()) {
            String cellHlc = extractStampHlc(entry.getValue());
            if (isValidTinyBaseHlc(cellHlc) && (!isValidTinyBaseHlc(best) || cellHlc.compareTo(best) > 0)) {
                best = cellHlc;
            }
        }
        return best;
    }

    private static JsonObject unwrapPlainRowFromStamp(JsonElement rowStampEl) {
        JsonObject plain = new JsonObject();
        if (rowStampEl == null || !rowStampEl.isJsonArray()) return plain;
        JsonArray rowArr = rowStampEl.getAsJsonArray();
        if (rowArr.size() < 1 || !rowArr.get(0).isJsonObject()) return plain;
        for (Map.Entry<String, JsonElement> cellEntry : rowArr.get(0).getAsJsonObject().entrySet()) {
            JsonElement cellValEl = cellEntry.getValue();
            if (cellValEl != null && cellValEl.isJsonArray()) {
                JsonArray cellStamp = cellValEl.getAsJsonArray();
                if (cellStamp.size() >= 1 && !cellStamp.get(0).isJsonNull()) {
                    plain.add(cellEntry.getKey(), cellStamp.get(0));
                }
            } else if (cellValEl != null && cellValEl.isJsonPrimitive()) {
                plain.add(cellEntry.getKey(), cellValEl);
            }
        }
        return plain;
    }

    /**
     * Merges `previousSnapshotEl` into `targetIncomingSnapshot` in-place using TinyBase HLC ordering.
     *
     * 为什么这么设计：
     * - `scouting_records` 与 `member_identities` 必须按**整行原子择优**合并，绝不可按 cell 拆拼，
     *   否则会把两次编辑拼出无法通过 `SP27_REC_V1` / `SP27_ID_V1` ECDSA 验签的撕裂载荷；
     * - `scouting_records` 故意以每条记录独立 UUID `id` 作为 rowId（无 `(event_id, match_number, team_number)`
     *   唯一约束），因此多名侦察员误记同场同队时会并存留待人工对账修改，绝不跨作者强行合并；
     * - 其余 8 张协作表按 cell HLC 合并，保留并发端各自修改的兄弟行与字段。
     * Returns true if any table/row/cell from previous was kept.
     */
    static boolean mergeTinyBaseSnapshotsByHlc(JsonElement targetIncomingSnapshot, JsonElement previousSnapshotEl) {
        if (targetIncomingSnapshot == null || !targetIncomingSnapshot.isJsonArray()
                || previousSnapshotEl == null || !previousSnapshotEl.isJsonArray()) {
            return false;
        }
        JsonArray incRoot = targetIncomingSnapshot.getAsJsonArray();
        JsonArray prevRoot = previousSnapshotEl.getAsJsonArray();
        if (incRoot.size() < 1 || !incRoot.get(0).isJsonArray()
                || prevRoot.size() < 1 || !prevRoot.get(0).isJsonArray()) {
            return false;
        }
        JsonArray incTablesStamp = incRoot.get(0).getAsJsonArray();
        JsonArray prevTablesStamp = prevRoot.get(0).getAsJsonArray();
        if (incTablesStamp.size() < 1 || !incTablesStamp.get(0).isJsonObject()
                || prevTablesStamp.size() < 1 || !prevTablesStamp.get(0).isJsonObject()) {
            return false;
        }
        JsonObject incTablesObj = incTablesStamp.get(0).getAsJsonObject();
        JsonObject prevTablesObj = prevTablesStamp.get(0).getAsJsonObject();
        boolean anyMerged = false;

        for (Map.Entry<String, JsonElement> prevTableEntry : prevTablesObj.entrySet()) {
            String tableId = prevTableEntry.getKey();
            JsonElement prevTableEl = prevTableEntry.getValue();
            if (prevTableEl == null || !prevTableEl.isJsonArray()) continue;
            JsonArray prevTableStamp = prevTableEl.getAsJsonArray();
            if (prevTableStamp.size() < 1 || !prevTableStamp.get(0).isJsonObject()) continue;
            JsonObject prevRowsObj = prevTableStamp.get(0).getAsJsonObject();
            if (prevRowsObj.size() == 0) continue;

            if (!incTablesObj.has(tableId) || !incTablesObj.get(tableId).isJsonArray()) {
                JsonArray copiedTable = prevTableEl.deepCopy().getAsJsonArray();
                trimStampHash(copiedTable);
                incTablesObj.add(tableId, copiedTable);
                anyMerged = true;
                continue;
            }

            MutableTableHandle incTable = getOrCreateMutableTable(targetIncomingSnapshot, tableId);
            if (incTable == null) continue;
            boolean tableMutated = false;
            boolean atomicSignedRowTable = ATOMIC_SIGNED_ROW_TABLES.contains(tableId);

            for (Map.Entry<String, JsonElement> prevRowEntry : prevRowsObj.entrySet()) {
                String rowId = prevRowEntry.getKey();
                JsonElement prevRowEl = prevRowEntry.getValue();
                if (prevRowEl == null || !prevRowEl.isJsonArray()) continue;

                if (!incTable.rowsObj().has(rowId) || !incTable.rowsObj().get(rowId).isJsonArray()) {
                    incTable.rowsObj().add(rowId, prevRowEl.deepCopy());
                    tableMutated = true;
                    continue;
                }

                JsonArray incRowStamp = incTable.rowsObj().get(rowId).getAsJsonArray();
                JsonArray prevRowStamp = prevRowEl.getAsJsonArray();
                if (incRowStamp.equals(prevRowStamp)) {
                    continue;
                }

                if (atomicSignedRowTable) {
                    JsonObject incPlain = unwrapPlainRowFromStamp(incRowStamp);
                    JsonObject prevPlain = unwrapPlainRowFromStamp(prevRowStamp);
                    boolean keepPrev = false;
                    if ("scouting_records".equals(tableId)) {
                        int incVer = getInt(incPlain, "version", 1);
                        int prevVer = getInt(prevPlain, "version", 1);
                        if (prevVer > incVer) {
                            keepPrev = true;
                        } else if (prevVer == incVer) {
                            // Why: never let an unsigned/stripped copy overwrite an ECDSA-signed row at the same version,
                            // even if rewriting eventId bumped the unsigned copy's cell HLC.
                            boolean incSigned = !getStr(incPlain, "authorSig", "").isBlank();
                            boolean prevSigned = !getStr(prevPlain, "authorSig", "").isBlank();
                            if (prevSigned && !incSigned) {
                                keepPrev = true;
                            } else if (prevSigned == incSigned) {
                                keepPrev = compareHlcStrings(extractRowMaxHlc(incRowStamp), extractRowMaxHlc(prevRowStamp)) < 0;
                            }
                        }
                    } else if ("member_identities".equals(tableId)) {
                        boolean incSigned = !getStr(incPlain, "hostSig", "").isBlank();
                        boolean prevSigned = !getStr(prevPlain, "hostSig", "").isBlank();
                        if (prevSigned && !incSigned) {
                            keepPrev = true;
                        } else if (prevSigned == incSigned) {
                            keepPrev = compareHlcStrings(extractRowMaxHlc(incRowStamp), extractRowMaxHlc(prevRowStamp)) < 0;
                        }
                    }
                    if (keepPrev) {
                        incTable.rowsObj().add(rowId, prevRowEl.deepCopy());
                        tableMutated = true;
                    }
                    continue;
                }

                if (incRowStamp.size() < 1 || !incRowStamp.get(0).isJsonObject()
                        || prevRowStamp.size() < 1 || !prevRowStamp.get(0).isJsonObject()) {
                    continue;
                }
                JsonObject incCells = incRowStamp.get(0).getAsJsonObject();
                JsonObject prevCells = prevRowStamp.get(0).getAsJsonObject();
                boolean rowMutated = false;

                for (Map.Entry<String, JsonElement> prevCellEntry : prevCells.entrySet()) {
                    String cellId = prevCellEntry.getKey();
                    JsonElement prevCellEl = prevCellEntry.getValue();
                    if (!incCells.has(cellId)) {
                        incCells.add(cellId, prevCellEl.deepCopy());
                        rowMutated = true;
                        continue;
                    }
                    JsonElement incCellEl = incCells.get(cellId);
                    if (incCellEl.equals(prevCellEl)) continue;
                    if (compareHlcStrings(extractStampHlc(incCellEl), extractStampHlc(prevCellEl)) < 0) {
                        incCells.add(cellId, prevCellEl.deepCopy());
                        rowMutated = true;
                    }
                }

                if (rowMutated && "pit_records".equals(tableId)) {
                    int incVer = getInt(unwrapPlainRowFromStamp(incRowStamp), "version", 1);
                    int prevVer = getInt(unwrapPlainRowFromStamp(prevRowStamp), "version", 1);
                    int maxVer = Math.max(incVer, prevVer);
                    if (maxVer > incVer) {
                        String bumpedHlc = compareHlcStrings(extractStampHlc(incCells.get("version")), extractStampHlc(prevCells.get("version"))) < 0
                                ? extractStampHlc(prevCells.get("version"))
                                : extractStampHlc(incCells.get("version"));
                        JsonArray verCell = new JsonArray();
                        verCell.add(maxVer);
                        verCell.add(bumpedHlc);
                        incCells.add("version", verCell);
                    }
                }

                if (rowMutated) {
                    trimStampHash(incRowStamp);
                    tableMutated = true;
                }
            }

            if (tableMutated) {
                trimStampHash(incTable.tableStamp());
                anyMerged = true;
            }
        }

        if (anyMerged) {
            trimStampHash(incTablesStamp);
        }
        return anyMerged;
    }

    private static void setStampedCell(JsonObject cellsObj, String cellId, JsonElement primitiveValue, String hlc) {
        JsonArray cellArr = new JsonArray();
        cellArr.add(primitiveValue);
        cellArr.add(hlc);
        cellsObj.add(cellId, cellArr);
    }

    private record SnapshotRow(String eventId, long snapshotRevision, String crdtSnapshotJson) {}

    /**
     * Updates scout display names inside persisted `event_crdt_state` snapshots when a user renames
     * their account.
     *
     * 为什么改名不清空 ECDSA 签名：userId 不可变且 `SP27_REC_V1` 规范载荷只绑定 `scoutId`、
     * 刻意不包含可变展示名 `scoutName`，因此更新快照里的展示名不会破坏原有签名；同时必须在改名同一事务内
     * 同步更新快照，防止后续 hydrateFromH2 把关系表已更新的 scout_name 又覆盖回旧用户名。
     */
    public static void syncUserRenameInCrdtSnapshots(Handle handle, String userId, String newUsername) {
        if (handle == null || userId == null || userId.isBlank() || newUsername == null || newUsername.isBlank()) {
            return;
        }
        // Use explicit rs.getString() because H2 returns JdbcClob rather than String in mapToMap()
        List<SnapshotRow> rows = handle.createQuery(
                        "SELECT event_id, snapshot_revision, crdt_snapshot_json FROM event_crdt_state")
                .map((rs, ctx) -> new SnapshotRow(
                        rs.getString("event_id"),
                        rs.getLong("snapshot_revision"),
                        rs.getString("crdt_snapshot_json")
                ))
                .list();
        for (SnapshotRow row : rows) {
            String eventId = row.eventId();
            long currentRev = row.snapshotRevision();
            String rawJson = row.crdtSnapshotJson();
            JsonElement snapEl = parseNullableJsonArray(rawJson);
            if (snapEl == null) continue;

            int[] hlcSeq = {0};
            boolean changed = false;
            changed |= updateUserFieldsInTable(snapEl, "scouting_records", "scoutId", userId, null, newUsername, true, false, hlcSeq);
            changed |= updateUserFieldsInTable(snapEl, "pit_records", "scoutId", userId, null, newUsername, true, false, hlcSeq);
            changed |= updateUserFieldsInTable(snapEl, "assignments", "scoutId", userId, null, newUsername, false, false, hlcSeq);

            if (changed) {
                handle.createUpdate(
                                "UPDATE event_crdt_state SET crdt_snapshot_json = :json, snapshot_revision = :rev, updated_at = CURRENT_TIMESTAMP WHERE event_id = :eventId")
                        .bind("json", new Gson().toJson(snapEl))
                        .bind("rev", currentRev + 1L)
                        .bind("eventId", eventId)
                        .execute();
            }
        }
    }

    /**
     * Synchronizes account merge or event-scoped scout migration into persisted `event_crdt_state`
     * snapshots.
     *
     * 为什么这里必须清空 `author_pub_key` / `author_sig`：`SP27_REC_V1` 将 `scoutId` 纳入签名载荷，
     * 变更 `scoutId` 后旧签名必然验签失败；清空后由新归属设备在下次水合时重新签名，避免同步时误判伪造。
     */
    public static void syncUserMigrationInCrdtSnapshots(
            Handle handle,
            String targetEventIdOrNull,
            String oldUserId,
            String newUserId,
            String newUsername
    ) {
        if (handle == null || oldUserId == null || oldUserId.isBlank() || newUserId == null || newUserId.isBlank()) {
            return;
        }
        List<SnapshotRow> rows;
        if (targetEventIdOrNull != null && !targetEventIdOrNull.isBlank()) {
            rows = handle.createQuery(
                            "SELECT event_id, snapshot_revision, crdt_snapshot_json FROM event_crdt_state WHERE event_id = :eventId")
                    .bind("eventId", targetEventIdOrNull)
                    .map((rs, ctx) -> new SnapshotRow(
                            rs.getString("event_id"),
                            rs.getLong("snapshot_revision"),
                            rs.getString("crdt_snapshot_json")
                    ))
                    .list();
        } else {
            rows = handle.createQuery(
                            "SELECT event_id, snapshot_revision, crdt_snapshot_json FROM event_crdt_state")
                    .map((rs, ctx) -> new SnapshotRow(
                            rs.getString("event_id"),
                            rs.getLong("snapshot_revision"),
                            rs.getString("crdt_snapshot_json")
                    ))
                    .list();
        }
        boolean idChanged = !oldUserId.equals(newUserId);
        String safeUsername = (newUsername != null && !newUsername.isBlank()) ? newUsername.trim() : null;
        for (SnapshotRow row : rows) {
            String eventId = row.eventId();
            long currentRev = row.snapshotRevision();
            JsonElement snapEl = parseNullableJsonArray(row.crdtSnapshotJson());
            if (snapEl == null) continue;

            int[] hlcSeq = {0};
            boolean changed = false;
            changed |= updateUserFieldsInTable(snapEl, "scouting_records", "scoutId", oldUserId, newUserId, safeUsername, true, idChanged, hlcSeq);
            changed |= updateUserFieldsInTable(snapEl, "pit_records", "scoutId", oldUserId, newUserId, safeUsername, true, false, hlcSeq);
            changed |= updateUserFieldsInTable(snapEl, "assignments", "scoutId", oldUserId, newUserId, safeUsername, false, false, hlcSeq);
            if (idChanged) {
                changed |= updateUserFieldsInTable(snapEl, "team_tags", "createdBy", oldUserId, newUserId, null, false, false, hlcSeq);
            }

            if (changed) {
                handle.createUpdate(
                                "UPDATE event_crdt_state SET crdt_snapshot_json = :json, snapshot_revision = :rev, updated_at = CURRENT_TIMESTAMP WHERE event_id = :eventId")
                        .bind("json", new Gson().toJson(snapEl))
                        .bind("rev", currentRev + 1L)
                        .bind("eventId", eventId)
                        .execute();
            }
        }
    }

    private static boolean updateUserFieldsInTable(
            JsonElement snapEl,
            String tableId,
            String idCellName,
            String oldUserId,
            String newUserIdOrNull,
            String newUsernameOrNull,
            boolean bumpVersion,
            boolean clearScoutingSignature,
            int[] hlcSeq
    ) {
        Map<String, JsonElement> rawRows = extractRawTableRows(snapEl, tableId);
        if (rawRows.isEmpty()) return false;
        MutableTableHandle tableHandle = getOrCreateMutableTable(snapEl, tableId);
        if (tableHandle == null) return false;
        Gson localGson = new Gson();
        boolean tableMutated = false;

        for (Map.Entry<String, JsonElement> entry : rawRows.entrySet()) {
            JsonElement rowEl = entry.getValue();
            if (rowEl == null || !rowEl.isJsonArray()) continue;
            JsonArray rowStamp = rowEl.getAsJsonArray();
            if (rowStamp.size() < 1 || !rowStamp.get(0).isJsonObject()) continue;
            JsonObject cellsObj = rowStamp.get(0).getAsJsonObject();
            JsonObject plain = unwrapPlainRowFromStamp(rowStamp);
            String existingId = getStr(plain, idCellName, "").trim();
            if (!oldUserId.equals(existingId)) continue;

            boolean rowMutated = false;
            if (newUserIdOrNull != null && !newUserIdOrNull.equals(existingId)) {
                setStampedCell(cellsObj, idCellName, localGson.toJsonTree(newUserIdOrNull), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                rowMutated = true;
            }
            if (newUsernameOrNull != null && !"team_tags".equals(tableId)) {
                setStampedCell(cellsObj, "scoutName", localGson.toJsonTree(newUsernameOrNull), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                rowMutated = true;
            }
            if (bumpVersion) {
                int nextVer = Math.max(1, getInt(plain, "version", 1)) + 1;
                setStampedCell(cellsObj, "version", localGson.toJsonTree(nextVer), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                rowMutated = true;
            }
            if (clearScoutingSignature) {
                // Why: TinyBase MergeableStore ignores omitted keys during HLC merge; write explicit ""
                // at a newer server HLC so client IndexedDB caches overwrite stale signatures instead of keeping them.
                setStampedCell(cellsObj, "authorPubKey", localGson.toJsonTree(""), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                setStampedCell(cellsObj, "authorSig", localGson.toJsonTree(""), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                rowMutated = true;
            }
            if (rowMutated) {
                trimStampHash(rowStamp);
                tableMutated = true;
            }
        }
        if (tableMutated) {
            trimStampHash(tableHandle.tableStamp());
            trimStampHash(tableHandle.tablesStamp());
        }
        return tableMutated;
    }

    /**
     * Reparents `event_crdt_state` from an offline stub event (`ext_<CODE>`) to an authoritative
     * event UUID: rewrites internal row `eventId` cells (stripping stale ECDSA signatures bound to
     * the old eventId) and HLC-merges into any existing authoritative snapshot so offline-only
     * tables (`pit_batteries`, `pit_ops_state`) and newer Pit cells are never dropped.
     *
     * 为什么内部遇到非数组占位 JSON（如旧版 `'{"tables":{}}'`）直接兼容跳过重写/合并：
     * 历史版本与 EventReparenting 测试存在非 TinyBase 数组形态的空占位记录，不能因解析失败打断整个迁入事务。
     */
    public static void reparentCrdtState(Handle handle, String oldEventId, String newEventId) {
        if (handle == null || oldEventId == null || newEventId == null || oldEventId.equals(newEventId)) {
            return;
        }
        ExistingStateMeta oldMeta = handle.createQuery(
                        "SELECT host_epoch, snapshot_revision, crdt_snapshot_json FROM event_crdt_state WHERE event_id = :id")
                .bind("id", oldEventId)
                .map((rs, ctx) -> new ExistingStateMeta(
                        rs.getInt("host_epoch"),
                        rs.getLong("snapshot_revision"),
                        rs.getString("crdt_snapshot_json")
                ))
                .findFirst()
                .orElse(null);
        if (oldMeta == null) {
            return;
        }
        ExistingStateMeta targetMeta = handle.createQuery(
                        "SELECT host_epoch, snapshot_revision, crdt_snapshot_json FROM event_crdt_state WHERE event_id = :id")
                .bind("id", newEventId)
                .map((rs, ctx) -> new ExistingStateMeta(
                        rs.getInt("host_epoch"),
                        rs.getLong("snapshot_revision"),
                        rs.getString("crdt_snapshot_json")
                ))
                .findFirst()
                .orElse(null);

        JsonElement oldSnap = parseNullableJsonArray(oldMeta.crdtSnapshotJson());
        if (oldSnap == null) {
            // Preserve compatibility with legacy non-array placeholder JSON rows (e.g. '{"tables":{}}')
            if (targetMeta == null) {
                handle.execute("UPDATE event_crdt_state SET event_id = ? WHERE event_id = ?", newEventId, oldEventId);
            } else {
                handle.execute("DELETE FROM event_crdt_state WHERE event_id = ?", oldEventId);
            }
            return;
        }

        JsonElement targetSnap = parseNullableJsonArray(targetMeta.crdtSnapshotJson());
        if (targetSnap != null) {
            // Why: prune stale stub scouting_records BEFORE rewriteSnapshotEventIdCells stamps them with
            // server NOW HLCs and clears authorSig, otherwise equal-version stub rows beat targetSnap rows.
            pruneStaleStubScoutingRecords(oldSnap, targetSnap);
        }
        rewriteSnapshotEventIdCells(oldSnap, oldEventId, newEventId);
        Gson localGson = new Gson();
        if (targetMeta == null) {
            handle.execute("DELETE FROM event_crdt_state WHERE event_id = ?", oldEventId);
            handle.createUpdate("""
                    MERGE INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json, updated_at)
                    KEY (event_id)
                    VALUES (:eventId, :hostEpoch, :snapshotRevision, :snapshotJson, CURRENT_TIMESTAMP)
                    """)
                    .bind("eventId", newEventId)
                    .bind("hostEpoch", Math.max(1, oldMeta.hostEpoch()))
                    .bind("snapshotRevision", Math.max(1L, oldMeta.snapshotRevision()))
                    .bind("snapshotJson", localGson.toJson(oldSnap))
                    .execute();
            return;
        }

        JsonElement mergedSnap;
        if (targetSnap != null) {
            mergedSnap = targetSnap.deepCopy();
            mergeTinyBaseSnapshotsByHlc(mergedSnap, oldSnap);
        } else {
            mergedSnap = oldSnap;
        }
        int mergedEpoch = Math.max(1, Math.max(targetMeta.hostEpoch(), oldMeta.hostEpoch()));
        long mergedRev = Math.max(targetMeta.snapshotRevision(), oldMeta.snapshotRevision()) + 1L;
        handle.createUpdate("""
                MERGE INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json, updated_at)
                KEY (event_id)
                VALUES (:eventId, :hostEpoch, :snapshotRevision, :snapshotJson, CURRENT_TIMESTAMP)
                """)
                .bind("eventId", newEventId)
                .bind("hostEpoch", mergedEpoch)
                .bind("snapshotRevision", mergedRev)
                .bind("snapshotJson", localGson.toJson(mergedSnap))
                .execute();
        handle.execute("DELETE FROM event_crdt_state WHERE event_id = ?", oldEventId);
    }

    private static void pruneStaleStubScoutingRecords(JsonElement oldSnap, JsonElement targetSnap) {
        MutableTableHandle oldTable = getOrCreateMutableTable(oldSnap, "scouting_records");
        MutableTableHandle targetTable = getOrCreateMutableTable(targetSnap, "scouting_records");
        if (oldTable == null || targetTable == null) return;
        JsonObject oldRows = oldTable.rowsObj();
        JsonObject targetRows = targetTable.rowsObj();
        java.util.List<String> toRemove = new java.util.ArrayList<>();
        for (Map.Entry<String, JsonElement> entry : oldRows.entrySet()) {
            String rowId = entry.getKey();
            if (!targetRows.has(rowId) || !entry.getValue().isJsonArray() || !targetRows.get(rowId).isJsonArray()) {
                continue;
            }
            JsonArray oldRowStamp = entry.getValue().getAsJsonArray();
            JsonArray targetRowStamp = targetRows.get(rowId).getAsJsonArray();
            JsonObject oldPlain = unwrapPlainRowFromStamp(oldRowStamp);
            JsonObject targetPlain = unwrapPlainRowFromStamp(targetRowStamp);
            int oldVer = getInt(oldPlain, "version", 1);
            int targetVer = getInt(targetPlain, "version", 1);
            if (targetVer > oldVer) {
                toRemove.add(rowId);
            } else if (targetVer == oldVer) {
                boolean targetHasSig = !getStr(targetPlain, "authorSig", "").isBlank();
                int hlcCmp = compareHlcStrings(extractRowMaxHlc(targetRowStamp), extractRowMaxHlc(oldRowStamp));
                if (targetHasSig || hlcCmp >= 0) {
                    toRemove.add(rowId);
                }
            }
        }
        for (String rowId : toRemove) {
            oldRows.remove(rowId);
        }
        if (!toRemove.isEmpty()) {
            trimStampHash(oldTable.tableStamp());
        }
    }

    private static void rewriteSnapshotEventIdCells(JsonElement snapEl, String oldEventId, String newEventId) {
        if (snapEl == null || !snapEl.isJsonArray()) return;
        JsonArray root = snapEl.getAsJsonArray();
        if (root.size() < 1 || !root.get(0).isJsonArray()) return;
        JsonArray tablesStamp = root.get(0).getAsJsonArray();
        if (tablesStamp.size() < 1 || !tablesStamp.get(0).isJsonObject()) return;
        JsonObject tablesObj = tablesStamp.get(0).getAsJsonObject();
        Gson localGson = new Gson();
        int[] hlcSeq = {0};
        boolean anyMutated = false;

        for (Map.Entry<String, JsonElement> tableEntry : tablesObj.entrySet()) {
            String tableId = tableEntry.getKey();
            JsonElement tableEl = tableEntry.getValue();
            if (tableEl == null || !tableEl.isJsonArray()) continue;
            JsonArray tableStamp = tableEl.getAsJsonArray();
            if (tableStamp.size() < 1 || !tableStamp.get(0).isJsonObject()) continue;
            JsonObject rowsObj = tableStamp.get(0).getAsJsonObject();
            boolean tableMutated = false;

            for (Map.Entry<String, JsonElement> rowEntry : rowsObj.entrySet()) {
                JsonElement rowEl = rowEntry.getValue();
                if (rowEl == null || !rowEl.isJsonArray()) continue;
                JsonArray rowStamp = rowEl.getAsJsonArray();
                if (rowStamp.size() < 1 || !rowStamp.get(0).isJsonObject()) continue;
                JsonObject cellsObj = rowStamp.get(0).getAsJsonObject();
                JsonObject plain = unwrapPlainRowFromStamp(rowStamp);
                String cellEventId = getStr(plain, "eventId", "").trim();
                if (!cellEventId.isEmpty() && (cellEventId.equals(oldEventId) || cellEventId.startsWith("ext_") || cellEventId.startsWith("EVT-") || cellEventId.startsWith("evt-"))) {
                    if (!newEventId.equals(cellEventId)) {
                        setStampedCell(cellsObj, "eventId", localGson.toJsonTree(newEventId), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                        if ("scouting_records".equals(tableId)) {
                            // Why: overwrite with "" at newer server HLC so TinyBase clients clear cached stale signatures.
                            setStampedCell(cellsObj, "authorPubKey", localGson.toJsonTree(""), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                            setStampedCell(cellsObj, "authorSig", localGson.toJsonTree(""), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                        } else if ("member_identities".equals(tableId)) {
                            setStampedCell(cellsObj, "hostSig", localGson.toJsonTree(""), nextServerHlcAfter(snapEl, hlcSeq[0]++));
                        }
                        trimStampHash(rowStamp);
                        tableMutated = true;
                    }
                }
            }
            if (tableMutated) {
                trimStampHash(tableStamp);
                anyMutated = true;
            }
        }
        if (anyMutated) {
            trimStampHash(tablesStamp);
        }
    }

    // 为什么在复合唯一键 MERGE 前先做主键冲突避让：
    // 不同设备离线生成或迁入时，可能出现“同一业务复合键对应不同 id”或“候选 id 已被另一赛事/复合键占用”，
    // 若直接执行 H2 MERGE KEY(...) 会触发主键唯一约束 500 导致整包 CRDT 事务回滚。
    /**
     * Marks duplicate scouting_records rows as tombstones inside the persisted `event_crdt_state`
     * snapshot using server HLCs strictly ahead of existing cells so client IndexedDB stores
     * converge on deletion instead of resurrecting losers.
     */
    public static boolean tombstoneScoutingRecordsInSnapshot(
            Handle handle,
            String eventId,
            Map<String, Integer> loserNewVersions
    ) {
        if (handle == null || eventId == null || eventId.isBlank()
                || loserNewVersions == null || loserNewVersions.isEmpty()) {
            return false;
        }
        SnapshotRow row = handle.createQuery(
                        "SELECT event_id, snapshot_revision, crdt_snapshot_json FROM event_crdt_state WHERE event_id = :eventId")
                .bind("eventId", eventId)
                .map((rs, ctx) -> new SnapshotRow(
                        rs.getString("event_id"),
                        rs.getLong("snapshot_revision"),
                        rs.getString("crdt_snapshot_json")
                ))
                .findFirst()
                .orElse(null);
        if (row == null) {
            return false;
        }
        JsonElement snapEl = parseNullableJsonArray(row.crdtSnapshotJson());
        if (snapEl == null) {
            return false;
        }
        MutableTableHandle tableHandle = getOrCreateMutableTable(snapEl, "scouting_records");
        if (tableHandle == null) {
            return false;
        }
        Gson localGson = new Gson();
        int[] hlcSeq = {0};
        boolean tableMutated = false;

        for (Map.Entry<String, Integer> entry : loserNewVersions.entrySet()) {
            String recId = entry.getKey();
            int nextVersion = Math.max(2, entry.getValue() != null ? entry.getValue() : 2);
            JsonElement existingEl = tableHandle.rowsObj().get(recId);
            if (existingEl == null || !existingEl.isJsonArray()) {
                continue;
            }
            JsonArray rowStamp = existingEl.getAsJsonArray();
            if (rowStamp.size() < 1 || !rowStamp.get(0).isJsonObject()) {
                continue;
            }
            JsonObject cellsObj = rowStamp.get(0).getAsJsonObject();
            setStampedCell(cellsObj, "isDeleted", localGson.toJsonTree(true), nextServerHlcAfter(snapEl, hlcSeq[0]++));
            setStampedCell(cellsObj, "version", localGson.toJsonTree(nextVersion), nextServerHlcAfter(snapEl, hlcSeq[0]++));
            setStampedCell(cellsObj, "authorPubKey", localGson.toJsonTree(""), nextServerHlcAfter(snapEl, hlcSeq[0]++));
            setStampedCell(cellsObj, "authorSig", localGson.toJsonTree(""), nextServerHlcAfter(snapEl, hlcSeq[0]++));
            trimStampHash(rowStamp);
            tableMutated = true;
        }
        if (!tableMutated) {
            return false;
        }
        trimStampHash(tableHandle.tableStamp());
        trimStampHash(tableHandle.tablesStamp());
        handle.createUpdate(
                        "UPDATE event_crdt_state SET crdt_snapshot_json = :json, snapshot_revision = :rev, updated_at = CURRENT_TIMESTAMP WHERE event_id = :eventId")
                .bind("json", localGson.toJson(snapEl))
                .bind("rev", row.snapshotRevision() + 1L)
                .bind("eventId", eventId)
                .execute();
        return true;
    }

    private static String resolveSafeCompositeRowPk(
            Handle handle,
            String tableName,
            String candidateId,
            String defaultId,
            String eventId,
            String existingKeySql,
            Map<String, Object> keyBinds
    ) {
        var existingQuery = handle.createQuery("SELECT id FROM " + tableName + " WHERE " + existingKeySql + " LIMIT 1");
        for (Map.Entry<String, Object> bind : keyBinds.entrySet()) {
            existingQuery.bind(bind.getKey(), bind.getValue());
        }
        String existingPk = existingQuery.mapTo(String.class).findFirst().orElse(null);

        String ownerEventOfCandidate = handle.createQuery("SELECT event_id FROM " + tableName + " WHERE id = :id LIMIT 1")
                .bind("id", candidateId)
                .mapTo(String.class)
                .findFirst()
                .orElse(null);

        if (ownerEventOfCandidate == null || Objects.equals(existingPk, candidateId)) {
            return candidateId;
        }
        if (existingPk != null) {
            return existingPk;
        }
        return findUnusedRowPk(handle, tableName, defaultId);
    }

    private static String findUnusedRowPk(Handle handle, String tableName, String preferredId) {
        String candidate = preferredId;
        for (int attempt = 0; attempt < 5; attempt++) {
            Integer exists = handle.createQuery("SELECT COUNT(*) FROM " + tableName + " WHERE id = :id")
                    .bind("id", candidate)
                    .mapTo(Integer.class)
                    .findFirst()
                    .orElse(0);
            if (exists == null || exists == 0) {
                return candidate;
            }
            candidate = preferredId + "_" + UUID.randomUUID().toString().substring(0, 8);
        }
        return preferredId + "_" + UUID.randomUUID();
    }

    private static Map<String, JsonElement> extractRawTableRows(JsonElement snapshotEl, String tableId) {
        Map<String, JsonElement> out = new LinkedHashMap<>();
        if (snapshotEl == null || !snapshotEl.isJsonArray()) return out;
        JsonArray root = snapshotEl.getAsJsonArray();
        if (root.size() < 1 || !root.get(0).isJsonArray()) return out;

        JsonArray tablesStamp = root.get(0).getAsJsonArray();
        if (tablesStamp.size() < 1 || !tablesStamp.get(0).isJsonObject()) return out;

        JsonObject tablesObj = tablesStamp.get(0).getAsJsonObject();
        JsonElement tableEl = tablesObj.get(tableId);
        if (tableEl == null || !tableEl.isJsonArray()) return out;

        JsonArray tableStamp = tableEl.getAsJsonArray();
        if (tableStamp.size() < 1 || !tableStamp.get(0).isJsonObject()) return out;

        JsonObject rowsObj = tableStamp.get(0).getAsJsonObject();
        for (Map.Entry<String, JsonElement> rowEntry : rowsObj.entrySet()) {
            out.put(rowEntry.getKey(), rowEntry.getValue());
        }
        return out;
    }

    private static MutableTableHandle getOrCreateMutableTable(JsonElement snapshotEl, String tableId) {
        if (snapshotEl == null || !snapshotEl.isJsonArray()) return null;
        JsonArray root = snapshotEl.getAsJsonArray();
        if (root.size() < 1 || !root.get(0).isJsonArray()) return null;

        JsonArray tablesStamp = root.get(0).getAsJsonArray();
        if (tablesStamp.size() < 1 || !tablesStamp.get(0).isJsonObject()) return null;

        JsonObject tablesObj = tablesStamp.get(0).getAsJsonObject();
        JsonElement tableEl = tablesObj.get(tableId);
        JsonArray tableStamp;
        if (tableEl == null || !tableEl.isJsonArray()) {
            tableStamp = new JsonArray();
            tableStamp.add(new JsonObject());
            tableStamp.add("");
            tablesObj.add(tableId, tableStamp);
        } else {
            tableStamp = tableEl.getAsJsonArray();
            if (tableStamp.size() < 1 || !tableStamp.get(0).isJsonObject()) {
                while (tableStamp.size() > 0) {
                    tableStamp.remove(tableStamp.size() - 1);
                }
                tableStamp.add(new JsonObject());
                tableStamp.add("");
            }
        }
        return new MutableTableHandle(tablesStamp, tableStamp, tableStamp.get(0).getAsJsonObject());
    }

    private static void trimStampHash(JsonArray stamp) {
        while (stamp != null && stamp.size() > 2) {
            stamp.remove(stamp.size() - 1);
        }
    }

    private static String queryEventHostId(Handle handle, String eventId) {
        return handle.createQuery("SELECT host_id FROM events WHERE id = :eventId")
                .bind("eventId", eventId)
                .mapTo(String.class)
                .findFirst()
                .orElse(null);
    }

    private static boolean isRegisteredUserWithPassword(Handle handle, String userId) {
        if (handle == null || userId == null || userId.isBlank()) {
            return false;
        }
        Integer count = handle.createQuery(
                        "SELECT COUNT(*) FROM users WHERE id = :id AND password IS NOT NULL AND TRIM(password) <> ''")
                .bind("id", userId)
                .mapTo(Integer.class)
                .findFirst()
                .orElse(0);
        return count != null && count > 0;
    }

    /**
     * Validates `member_identities` rows when a non-Host member calls PUT /crdt-state:
     * - Blocks non-Host callers from injecting a self-signed Host master-key bootstrap anchor
     *   on the authoritative Host database (where eventHostId is a locally registered user with password).
     * - Preserves cold-replica sync (e.g. standby laptop HostB where eventHostId is a passwordless placeholder)
     *   by allowing at most one cryptographically valid self-signed Host anchor when no Host key is pinned yet.
     * - Requires Host countersignature (`hostSig` verified against a trusted Host key) for any third-party
     *   key binding, while allowing a non-Host caller to publish only their own unsigned self-row (`userId == callerUserId`).
     * - Restores previously persisted `member_identities` rows of other users if tampered or omitted.
     */
    private void sanitizeNonHostMemberIdentities(
            Handle handle,
            String eventId,
            String callerUserId,
            JsonElement persistedSnapshotEl,
            JsonElement previousSnapshotEl
    ) {
        Map<String, JsonObject> incomingPlainRows = extractTableRows(persistedSnapshotEl, "member_identities");
        Map<String, JsonElement> incomingRawRows = extractRawTableRows(persistedSnapshotEl, "member_identities");
        Map<String, JsonObject> previousPlainRows = extractTableRows(previousSnapshotEl, "member_identities");
        Map<String, JsonElement> previousRawRows = extractRawTableRows(previousSnapshotEl, "member_identities");

        if (incomingRawRows.isEmpty() && previousRawRows.isEmpty()) {
            return;
        }

        MutableTableHandle tableHandle = getOrCreateMutableTable(persistedSnapshotEl, "member_identities");
        if (tableHandle == null) {
            return;
        }

        String eventHostId = queryEventHostId(handle, eventId);
        boolean hostIsRegisteredLocalUser = isRegisteredUserWithPassword(handle, eventHostId);

        Set<String> trustedHostKeys = new HashSet<>();
        if (eventHostId != null && !eventHostId.isBlank()) {
            List<String> dbHostKeys = handle.createQuery(
                            "SELECT DISTINCT author_pub_key FROM scouting_records " +
                            "WHERE event_id = :eventId AND scout_id = :hostId " +
                            "AND author_pub_key IS NOT NULL AND TRIM(author_pub_key) <> ''")
                    .bind("eventId", eventId)
                    .bind("hostId", eventHostId)
                    .mapTo(String.class)
                    .list();
            for (String k : dbHostKeys) {
                if (k != null && !k.isBlank()) {
                    trustedHostKeys.add(k.trim());
                }
            }

            for (JsonObject prevRow : previousPlainRows.values()) {
                String rowEventId = getStr(prevRow, "eventId", "").trim();
                if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) continue;
                String uId = getStr(prevRow, "userId", "").trim();
                String devId = getStr(prevRow, "deviceId", "").trim();
                String pubKey = getStr(prevRow, "signingPubKeyHex", "").trim();
                String hPub = getStr(prevRow, "hostPubKey", "").trim();
                String hSig = getStr(prevRow, "hostSig", "").trim();
                if (eventHostId.equals(uId)
                        && !pubKey.isEmpty()
                        && pubKey.equals(hPub)
                        && EcdsaRecordVerifier.verifyMemberIdentityCanonical(
                                rowEventId.isEmpty() ? eventId : rowEventId,
                                uId, devId, pubKey, hPub, hSig)) {
                    trustedHostKeys.add(pubKey);
                }
            }

            if (trustedHostKeys.isEmpty() && !hostIsRegisteredLocalUser) {
                for (JsonObject incRow : incomingPlainRows.values()) {
                    String rowEventId = getStr(incRow, "eventId", "").trim();
                    if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) continue;
                    String uId = getStr(incRow, "userId", "").trim();
                    String devId = getStr(incRow, "deviceId", "").trim();
                    String pubKey = getStr(incRow, "signingPubKeyHex", "").trim();
                    String hPub = getStr(incRow, "hostPubKey", "").trim();
                    String hSig = getStr(incRow, "hostSig", "").trim();
                    if (eventHostId.equals(uId)
                            && !pubKey.isEmpty()
                            && pubKey.equals(hPub)
                            && EcdsaRecordVerifier.verifyMemberIdentityCanonical(
                                    rowEventId.isEmpty() ? eventId : rowEventId,
                                    uId, devId, pubKey, hPub, hSig)) {
                        trustedHostKeys.add(pubKey);
                        break;
                    }
                }
            }
        }

        boolean snapshotMutated = false;

        for (String rowId : new ArrayList<>(incomingRawRows.keySet())) {
            JsonElement incomingRaw = incomingRawRows.get(rowId);
            JsonElement previousRaw = previousRawRows.get(rowId);
            if (previousRaw != null && previousRaw.equals(incomingRaw)) {
                continue;
            }
            JsonObject row = incomingPlainRows.get(rowId);
            JsonObject prevPlain = previousPlainRows.get(rowId);
            if (!isNonHostMemberIdentityAuthorized(
                    eventId, callerUserId, trustedHostKeys, row, prevPlain)) {
                if (previousRaw != null) {
                    tableHandle.rowsObj().add(rowId, previousRaw.deepCopy());
                } else {
                    tableHandle.rowsObj().remove(rowId);
                }
                snapshotMutated = true;
            }
        }

        for (Map.Entry<String, JsonElement> prevEntry : previousRawRows.entrySet()) {
            String prevRowId = prevEntry.getKey();
            if (incomingRawRows.containsKey(prevRowId)) {
                continue;
            }
            JsonObject prevPlain = previousPlainRows.get(prevRowId);
            String prevUserId = prevPlain != null ? getStr(prevPlain, "userId", "").trim() : "";
            if (!Objects.equals(prevUserId, callerUserId)) {
                tableHandle.rowsObj().add(prevRowId, prevEntry.getValue().deepCopy());
                snapshotMutated = true;
            }
        }

        if (snapshotMutated) {
            trimStampHash(tableHandle.tableStamp());
            trimStampHash(tableHandle.tablesStamp());
        }
    }

    private static boolean isNonHostMemberIdentityAuthorized(
            String eventId,
            String callerUserId,
            Set<String> trustedHostKeys,
            JsonObject row,
            JsonObject prevPlain
    ) {
        if (row == null) return false;
        String rowEventId = getStr(row, "eventId", "").trim();
        if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) {
            return false;
        }
        String userId = getStr(row, "userId", "").trim();
        String deviceId = getStr(row, "deviceId", "").trim();
        String pubKey = getStr(row, "signingPubKeyHex", "").trim();
        if (userId.isEmpty() || deviceId.isEmpty() || pubKey.isEmpty()) {
            return false;
        }
        if (prevPlain != null) {
            String prevUserId = getStr(prevPlain, "userId", "").trim();
            if (!prevUserId.isEmpty() && !prevUserId.equals(userId)) {
                return false;
            }
        }
        String hostPubKey = getStr(row, "hostPubKey", "").trim();
        String hostSig = getStr(row, "hostSig", "").trim();
        if (hostPubKey.isEmpty() && hostSig.isEmpty()) {
            if (!Objects.equals(userId, callerUserId)) {
                return false;
            }
            if (prevPlain != null && !getStr(prevPlain, "hostSig", "").trim().isEmpty()) {
                return false;
            }
            return true;
        }
        if (hostPubKey.isEmpty() || hostSig.isEmpty() || trustedHostKeys.isEmpty() || !trustedHostKeys.contains(hostPubKey)) {
            return false;
        }
        return EcdsaRecordVerifier.verifyMemberIdentityCanonical(
                rowEventId.isEmpty() ? eventId : rowEventId,
                userId,
                deviceId,
                pubKey,
                hostPubKey,
                hostSig
        );
    }

    private static ScoutingRecord queryExistingScoutingRecord(Handle handle, String id) {
        return handle.createQuery(
                        "SELECT id, event_id, scout_id, author_pub_key, author_sig, version FROM scouting_records WHERE id = :id")
                .bind("id", id)
                .map((rs, ctx) -> {
                    ScoutingRecord ex = new ScoutingRecord();
                    ex.setId(rs.getString("id"));
                    ex.setEventId(rs.getString("event_id"));
                    ex.setScoutId(rs.getString("scout_id"));
                    ex.setAuthorPubKey(rs.getString("author_pub_key"));
                    ex.setAuthorSig(rs.getString("author_sig"));
                    ex.setVersion(Math.max(1, rs.getInt("version")));
                    return ex;
                })
                .findFirst()
                .orElse(null);
    }

    private static ScoutingRecord toCandidateScoutingRecord(String id, String eventId, JsonObject row) {
        ScoutingRecord candidate = new ScoutingRecord();
        candidate.setId(id);
        candidate.setEventId(eventId);
        candidate.setScoutId(getStr(row, "scoutId", "").trim());
        candidate.setMatchNumber(getInt(row, "matchNumber", 0));
        candidate.setTeamNumber(getInt(row, "teamNumber", 0));
        candidate.setAutoScore(getInt(row, "autoScore", 0));
        candidate.setTeleopScore(getInt(row, "teleopScore", 0));
        candidate.setEndgameScore(getInt(row, "endgameScore", 0));
        candidate.setTotalScore(getInt(row, "totalScore", 0));
        candidate.setNotes(getStr(row, "notes", ""));
        candidate.setRawData(getStr(row, "rawDataJson", "{}"));
        candidate.setIsBroken(getBool(row, "isBroken", false));
        candidate.setIsDeleted(getBool(row, "isDeleted", false));
        candidate.setAuthorPubKey(truncateNullable(getStrOrNull(row, "authorPubKey"), 256));
        candidate.setAuthorSig(truncateNullable(getStrOrNull(row, "authorSig"), 256));
        candidate.setHostSig(truncateNullable(getStrOrNull(row, "hostSig"), 256));
        return candidate;
    }

    private static boolean isNonHostScoutingRowAuthorized(
            Handle handle,
            String eventId,
            String eventHostId,
            String callerUserId,
            String rowId,
            JsonObject row,
            EcdsaRecordVerifier.KeyBindings[] cachedBindingsHolder
    ) {
        if (row == null) return false;
        String rowEventId = getStr(row, "eventId", eventId);
        if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) {
            return false;
        }
        String id = nonBlankOr(getStr(row, "id", ""), rowId);
        int matchNumber = getInt(row, "matchNumber", 0);
        int teamNumber = getInt(row, "teamNumber", 0);
        if (id.isEmpty() || matchNumber <= 0 || teamNumber <= 0) {
            return false;
        }
        ScoutingRecord candidate = toCandidateScoutingRecord(id, eventId, row);
        ScoutingRecord existing = queryExistingScoutingRecord(handle, id);
        if (existing != null && !Objects.equals(existing.getEventId(), eventId)) {
            return false;
        }
        if (Objects.equals(candidate.getScoutId(), callerUserId)) {
            return existing == null || Objects.equals(existing.getScoutId(), callerUserId);
        }
        if (cachedBindingsHolder[0] == null) {
            cachedBindingsHolder[0] = EcdsaRecordVerifier.loadTrustedKeyBindings(handle, eventId, eventHostId);
        }
        return EcdsaRecordVerifier.verifyNonHostPeerRecordAuthorization(
                handle, eventId, eventHostId, callerUserId, candidate, existing, cachedBindingsHolder[0]).allowed();
    }

    /**
     * Validates all incoming `scouting_records` rows when a non-Host member calls PUT /crdt-state,
     * stripping forged rows and restoring previously persisted trusted rows if tampered or omitted.
     */
    private NonHostSanitizeResult sanitizeNonHostScoutingSnapshot(
            Handle handle,
            String eventId,
            String callerUserId,
            JsonElement persistedSnapshotEl,
            JsonElement previousSnapshotEl
    ) {
        Map<String, JsonObject> incomingPlainRows = extractTableRows(persistedSnapshotEl, "scouting_records");
        Map<String, JsonElement> incomingRawRows = extractRawTableRows(persistedSnapshotEl, "scouting_records");
        Map<String, JsonObject> previousPlainRows = extractTableRows(previousSnapshotEl, "scouting_records");
        Map<String, JsonElement> previousRawRows = extractRawTableRows(previousSnapshotEl, "scouting_records");

        if (incomingRawRows.isEmpty() && previousRawRows.isEmpty()) {
            return new NonHostSanitizeResult(Collections.emptySet(), false);
        }

        MutableTableHandle tableHandle = getOrCreateMutableTable(persistedSnapshotEl, "scouting_records");
        if (tableHandle == null) {
            return new NonHostSanitizeResult(Collections.emptySet(), false);
        }

        String eventHostId = queryEventHostId(handle, eventId);
        EcdsaRecordVerifier.KeyBindings[] cachedBindingsHolder = new EcdsaRecordVerifier.KeyBindings[1];
        Set<String> rejectedRowIds = new HashSet<>();
        boolean snapshotMutated = false;

        for (String rowId : new ArrayList<>(incomingRawRows.keySet())) {
            JsonElement incomingRaw = incomingRawRows.get(rowId);
            JsonElement previousRaw = previousRawRows.get(rowId);
            if (previousRaw != null && previousRaw.equals(incomingRaw)) {
                continue;
            }
            JsonObject row = incomingPlainRows.get(rowId);
            if (!isNonHostScoutingRowAuthorized(handle, eventId, eventHostId, callerUserId, rowId, row, cachedBindingsHolder)) {
                rejectedRowIds.add(rowId);
                if (previousRaw != null) {
                    tableHandle.rowsObj().add(rowId, previousRaw.deepCopy());
                } else {
                    tableHandle.rowsObj().remove(rowId);
                }
                snapshotMutated = true;
            }
        }

        for (Map.Entry<String, JsonElement> prevEntry : previousRawRows.entrySet()) {
            String prevRowId = prevEntry.getKey();
            if (incomingRawRows.containsKey(prevRowId)) {
                continue;
            }
            JsonObject prevPlain = previousPlainRows.get(prevRowId);
            String prevScoutId = prevPlain != null ? getStr(prevPlain, "scoutId", "").trim() : "";
            if (!Objects.equals(prevScoutId, callerUserId)) {
                tableHandle.rowsObj().add(prevRowId, prevEntry.getValue().deepCopy());
                rejectedRowIds.add(prevRowId);
                snapshotMutated = true;
            }
        }

        if (snapshotMutated) {
            trimStampHash(tableHandle.tableStamp());
            trimStampHash(tableHandle.tablesStamp());
        }

        return new NonHostSanitizeResult(rejectedRowIds, snapshotMutated);
    }

    /**
     * Restores host-only CRDT tables (`custom_fields`, `schedules`, `assignments`) back to their
     * previously persisted state when a non-Host member calls PUT /crdt-state on an authoritative Host DB.
     */
    private void sanitizeNonHostReadOnlyTable(
            JsonElement persistedSnapshotEl,
            JsonElement previousSnapshotEl,
            String tableId
    ) {
        Map<String, JsonElement> incomingRawRows = extractRawTableRows(persistedSnapshotEl, tableId);
        Map<String, JsonElement> previousRawRows = extractRawTableRows(previousSnapshotEl, tableId);
        if (incomingRawRows.isEmpty() && previousRawRows.isEmpty()) {
            return;
        }
        MutableTableHandle tableHandle = getOrCreateMutableTable(persistedSnapshotEl, tableId);
        if (tableHandle == null) {
            return;
        }
        boolean snapshotMutated = false;
        for (String rowId : new ArrayList<>(incomingRawRows.keySet())) {
            JsonElement incomingRaw = incomingRawRows.get(rowId);
            JsonElement previousRaw = previousRawRows.get(rowId);
            if (previousRaw == null) {
                tableHandle.rowsObj().remove(rowId);
                snapshotMutated = true;
            } else if (!previousRaw.equals(incomingRaw)) {
                tableHandle.rowsObj().add(rowId, previousRaw.deepCopy());
                snapshotMutated = true;
            }
        }
        for (Map.Entry<String, JsonElement> prevEntry : previousRawRows.entrySet()) {
            if (!incomingRawRows.containsKey(prevEntry.getKey())) {
                tableHandle.rowsObj().add(prevEntry.getKey(), prevEntry.getValue().deepCopy());
                snapshotMutated = true;
            }
        }
        if (snapshotMutated) {
            trimStampHash(tableHandle.tableStamp());
            trimStampHash(tableHandle.tablesStamp());
        }
    }

    private static boolean isValidTeamTagName(String normalizedTag) {
        return normalizedTag != null
                && !normalizedTag.isEmpty()
                && normalizedTag.length() <= 30
                && !normalizedTag.contains(".")
                && normalizedTag.matches("^[\\p{L}\\p{N} _#-]+$");
    }

    /**
     * Enforces TeamTagRoutes parity on `team_tags` when a non-Host member pushes CRDT state
     * to an authoritative Host DB: creator-only delete, no creator/preset spoofing, tag char/length
     * whitelist, and <= 15 active tags per team.
     */
    private Set<String> sanitizeNonHostTeamTags(
            Handle handle,
            String eventId,
            String callerUserId,
            JsonElement persistedSnapshotEl,
            JsonElement previousSnapshotEl
    ) {
        Map<String, JsonObject> incomingPlainRows = extractTableRows(persistedSnapshotEl, "team_tags");
        Map<String, JsonElement> incomingRawRows = extractRawTableRows(persistedSnapshotEl, "team_tags");
        Map<String, JsonObject> previousPlainRows = extractTableRows(previousSnapshotEl, "team_tags");
        Map<String, JsonElement> previousRawRows = extractRawTableRows(previousSnapshotEl, "team_tags");
        Set<String> rejectedRowIds = new HashSet<>();

        if (incomingRawRows.isEmpty() && previousRawRows.isEmpty()) {
            return rejectedRowIds;
        }
        MutableTableHandle tableHandle = getOrCreateMutableTable(persistedSnapshotEl, "team_tags");
        if (tableHandle == null) {
            return rejectedRowIds;
        }

        // Load existing DB tag creators & per-team counts for authoritative checks
        Map<String, String> dbCreatorByTeamAndTag = new HashMap<>();
        Map<String, String> dbCreatorById = new HashMap<>();
        Map<Integer, Set<String>> activeTagsByTeam = new HashMap<>();
        handle.createQuery("SELECT id, team_number, LOWER(tag) AS ltag, created_by FROM team_tags WHERE event_id = :eventId")
                .bind("eventId", eventId)
                .map((rs, ctx) -> {
                    String id = rs.getString("id");
                    int teamNum = rs.getInt("team_number");
                    String ltag = rs.getString("ltag");
                    String creator = rs.getString("created_by");
                    if (id != null && creator != null) dbCreatorById.put(id, creator);
                    if (ltag != null) {
                        if (creator != null) dbCreatorByTeamAndTag.put(teamNum + "::" + ltag, creator);
                        activeTagsByTeam.computeIfAbsent(teamNum, k -> new HashSet<>()).add(ltag);
                    }
                    return null;
                })
                .list();

        boolean snapshotMutated = false;
        for (String rowId : new ArrayList<>(incomingRawRows.keySet())) {
            JsonElement incomingRaw = incomingRawRows.get(rowId);
            JsonElement previousRaw = previousRawRows.get(rowId);
            if (previousRaw != null && previousRaw.equals(incomingRaw)) {
                continue;
            }
            JsonObject row = incomingPlainRows.get(rowId);
            JsonObject prevPlain = previousPlainRows.get(rowId);
            boolean reject = false;
            if (row == null) {
                reject = true;
            } else {
                String rowEventId = getStr(row, "eventId", eventId);
                int teamNumber = getInt(row, "teamNumber", parseTeamPrefix(rowId));
                String rawTag = getStr(row, "tag", "");
                if (rawTag.isEmpty()) {
                    int idx = rowId.indexOf("::");
                    if (idx >= 0 && idx + 2 < rowId.length()) {
                        rawTag = rowId.substring(idx + 2);
                    }
                }
                String normalizedTag = normalizeTag(rawTag);
                String rowTagId = nonBlankOr(getStr(row, "id", ""), eventId + "_tag_" + teamNumber + "_" + normalizedTag);
                boolean active = getBool(row, "active", true);
                String existingCreator = prevPlain != null ? getStrOrNull(prevPlain, "createdBy") : null;
                if (existingCreator == null || existingCreator.isBlank()) {
                    existingCreator = dbCreatorByTeamAndTag.get(teamNumber + "::" + normalizedTag.toLowerCase(Locale.ROOT));
                }
                if ((existingCreator == null || existingCreator.isBlank()) && !rowTagId.isBlank()) {
                    existingCreator = dbCreatorById.get(rowTagId);
                }

                if ((!rowEventId.isEmpty() && !eventId.equals(rowEventId))
                        || teamNumber <= 0
                        || !isValidTeamTagName(normalizedTag)) {
                    reject = true;
                } else if (!active) {
                    boolean existedBefore = prevPlain != null
                            || dbCreatorByTeamAndTag.containsKey(teamNumber + "::" + normalizedTag.toLowerCase(Locale.ROOT))
                            || dbCreatorById.containsKey(rowTagId);
                    if (existedBefore) {
                        boolean isCreator = callerUserId != null
                                && existingCreator != null
                                && callerUserId.equals(existingCreator.trim());
                        if (!isCreator) {
                            reject = true;
                        }
                    }
                } else {
                    boolean isPreset = getBool(row, "isPreset", false);
                    String rowCreatedBy = getStr(row, "createdBy", "").trim();
                    if (isPreset) {
                        reject = true;
                    } else if (existingCreator != null && !existingCreator.isBlank()) {
                        if (!Objects.equals(existingCreator.trim(), callerUserId)
                                && !rowCreatedBy.isEmpty()
                                && !Objects.equals(rowCreatedBy, existingCreator.trim())) {
                            reject = true;
                        }
                    } else {
                        if (!rowCreatedBy.isEmpty() && !Objects.equals(rowCreatedBy, callerUserId)) {
                            reject = true;
                        } else {
                            Set<String> teamTags = activeTagsByTeam.computeIfAbsent(teamNumber, k -> new HashSet<>());
                            String lowerTag = normalizedTag.toLowerCase(Locale.ROOT);
                            if (!teamTags.contains(lowerTag) && teamTags.size() >= 15) {
                                reject = true;
                            } else {
                                teamTags.add(lowerTag);
                            }
                        }
                    }
                }
            }

            if (reject) {
                rejectedRowIds.add(rowId);
                if (previousRaw != null) {
                    tableHandle.rowsObj().add(rowId, previousRaw.deepCopy());
                } else {
                    tableHandle.rowsObj().remove(rowId);
                }
                snapshotMutated = true;
            }
        }

        for (Map.Entry<String, JsonElement> prevEntry : previousRawRows.entrySet()) {
            String prevRowId = prevEntry.getKey();
            if (incomingRawRows.containsKey(prevRowId)) {
                continue;
            }
            JsonObject prevPlain = previousPlainRows.get(prevRowId);
            String prevCreator = prevPlain != null ? getStr(prevPlain, "createdBy", "").trim() : "";
            if (!Objects.equals(prevCreator, callerUserId)) {
                tableHandle.rowsObj().add(prevRowId, prevEntry.getValue().deepCopy());
                rejectedRowIds.add(prevRowId);
                snapshotMutated = true;
            }
        }

        if (snapshotMutated) {
            trimStampHash(tableHandle.tableStamp());
            trimStampHash(tableHandle.tablesStamp());
        }
        return rejectedRowIds;
    }

    /**
     * Allows collaborative pit edits by non-host members, while blocking non-host soft-deletion
     * (`isDeleted = true`) of pit records authored by another user on an authoritative Host DB.
     */
    private Set<String> sanitizeNonHostPitDeletes(
            Handle handle,
            String eventId,
            String callerUserId,
            JsonElement persistedSnapshotEl,
            JsonElement previousSnapshotEl
    ) {
        Map<String, JsonObject> incomingPlainRows = extractTableRows(persistedSnapshotEl, "pit_records");
        Map<String, JsonElement> incomingRawRows = extractRawTableRows(persistedSnapshotEl, "pit_records");
        Map<String, JsonObject> previousPlainRows = extractTableRows(previousSnapshotEl, "pit_records");
        Map<String, JsonElement> previousRawRows = extractRawTableRows(previousSnapshotEl, "pit_records");
        Set<String> rejectedRowIds = new HashSet<>();

        if (incomingRawRows.isEmpty() && previousRawRows.isEmpty()) {
            return rejectedRowIds;
        }
        MutableTableHandle tableHandle = getOrCreateMutableTable(persistedSnapshotEl, "pit_records");
        if (tableHandle == null) {
            return rejectedRowIds;
        }

        Map<Integer, String> dbScoutByTeam = new HashMap<>();
        handle.createQuery("SELECT team_number, scout_id FROM pit_scouting_records WHERE event_id = :eventId")
                .bind("eventId", eventId)
                .map((rs, ctx) -> {
                    String sId = rs.getString("scout_id");
                    if (sId != null) dbScoutByTeam.put(rs.getInt("team_number"), sId);
                    return null;
                })
                .list();

        boolean snapshotMutated = false;
        for (String rowId : new ArrayList<>(incomingRawRows.keySet())) {
            JsonElement incomingRaw = incomingRawRows.get(rowId);
            JsonElement previousRaw = previousRawRows.get(rowId);
            if (previousRaw != null && previousRaw.equals(incomingRaw)) {
                continue;
            }
            JsonObject row = incomingPlainRows.get(rowId);
            if (row == null) continue;
            boolean isDeleted = getBool(row, "isDeleted", false);
            if (!isDeleted) continue;

            int teamNumber = getInt(row, "teamNumber", parseIntSafe(rowId, 0));
            JsonObject prevPlain = previousPlainRows.get(rowId);
            String existingScoutId = prevPlain != null ? getStr(prevPlain, "scoutId", "").trim() : "";
            if (existingScoutId.isEmpty() && teamNumber > 0) {
                String fromDb = dbScoutByTeam.get(teamNumber);
                if (fromDb != null) existingScoutId = fromDb.trim();
            }
            if (!existingScoutId.isEmpty() && !Objects.equals(existingScoutId, callerUserId)) {
                rejectedRowIds.add(rowId);
                if (teamNumber > 0) rejectedRowIds.add(String.valueOf(teamNumber));
                if (previousRaw != null) {
                    tableHandle.rowsObj().add(rowId, previousRaw.deepCopy());
                } else {
                    tableHandle.rowsObj().remove(rowId);
                }
                snapshotMutated = true;
            }
        }

        if (snapshotMutated) {
            trimStampHash(tableHandle.tableStamp());
            trimStampHash(tableHandle.tablesStamp());
        }
        return rejectedRowIds;
    }

    private static final Set<String> VALID_BATTERY_COLORS = Set.of("red", "blue", "green", "amber", "purple", "slate");
    private static final Set<String> VALID_BATTERY_STATUSES = Set.of("READY", "IN_ROBOT", "COOLDOWN", "CHARGING", "RETIRED");
    private static final Set<String> VALID_BATTERY_GRADES = Set.of("A", "B", "C", "WARN");
    private static final Set<String> VALID_BATTERY_CHEMISTRIES = Set.of("NIMH_12V", "SLA_12V");

    /**
     * Sanitizes collaborative Pit Hub CRDT tables (`pit_batteries`, `pit_ops_state`) in-place
     * before persisting `event_crdt_state.crdt_snapshot_json`: enforces eventId isolation,
     * length/range clamping, enum whitelists, and row-count caps without blocking team-wide edits.
     */
    private void sanitizePitBoxTables(String eventId, JsonElement persistedSnapshotEl) {
        sanitizePitBatteriesTable(eventId, persistedSnapshotEl);
        sanitizePitOpsStateTable(eventId, persistedSnapshotEl);
    }

    private void sanitizePitBatteriesTable(String eventId, JsonElement persistedSnapshotEl) {
        Map<String, JsonElement> rawRows = extractRawTableRows(persistedSnapshotEl, "pit_batteries");
        if (rawRows.isEmpty()) return;

        MutableTableHandle tableHandle = getOrCreateMutableTable(persistedSnapshotEl, "pit_batteries");
        if (tableHandle == null) return;
        Map<String, JsonObject> plainRows = extractTableRows(persistedSnapshotEl, "pit_batteries");

        boolean snapshotMutated = false;
        List<Map.Entry<String, Long>> validEntries = new ArrayList<>();

        for (String rowId : new ArrayList<>(rawRows.keySet())) {
            JsonObject row = plainRows.get(rowId);
            JsonElement rawRowEl = rawRows.get(rowId);
            if (row == null || rawRowEl == null || !rawRowEl.isJsonArray()) {
                tableHandle.rowsObj().remove(rowId);
                snapshotMutated = true;
                continue;
            }
            String rowEventId = getStr(row, "eventId", "").trim();
            if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) {
                tableHandle.rowsObj().remove(rowId);
                snapshotMutated = true;
                continue;
            }

            JsonArray rowStamp = rawRowEl.getAsJsonArray();
            if (rowStamp.size() < 1 || !rowStamp.get(0).isJsonObject()) {
                tableHandle.rowsObj().remove(rowId);
                snapshotMutated = true;
                continue;
            }
            JsonObject cellsObj = rowStamp.get(0).getAsJsonObject();
            boolean rowMutated = false;

            rowMutated |= clampStringCell(cellsObj, "id", truncate(nonBlankOr(getStr(row, "id", ""), rowId), 64));
            rowMutated |= clampStringCell(cellsObj, "eventId", eventId);
            rowMutated |= clampStringCell(cellsObj, "label", truncate(nonBlankOr(getStr(row, "label", ""), "BAT-01"), 24));
            rowMutated |= clampStringCell(cellsObj, "notes", truncate(getStr(row, "notes", "").trim(), 160));
            rowMutated |= clampStringCell(cellsObj, "lastMatchKey", truncate(getStr(row, "lastMatchKey", "").trim(), 24));
            rowMutated |= clampStringCell(cellsObj, "updatedBy", truncate(getStr(row, "updatedBy", "").trim(), 64));

            String rawColor = getStr(row, "tagColor", "slate").trim().toLowerCase(Locale.ROOT);
            rowMutated |= clampStringCell(cellsObj, "tagColor", VALID_BATTERY_COLORS.contains(rawColor) ? rawColor : "slate");

            String rawStatus = getStr(row, "status", "READY").trim().toUpperCase(Locale.ROOT);
            rowMutated |= clampStringCell(cellsObj, "status", VALID_BATTERY_STATUSES.contains(rawStatus) ? rawStatus : "READY");

            String rawGrade = getStr(row, "healthGrade", "A").trim().toUpperCase(Locale.ROOT);
            rowMutated |= clampStringCell(cellsObj, "healthGrade", VALID_BATTERY_GRADES.contains(rawGrade) ? rawGrade : "A");

            String rawChemistry = getStr(row, "chemistry", "NIMH_12V").trim().toUpperCase(Locale.ROOT);
            rowMutated |= clampStringCell(cellsObj, "chemistry", VALID_BATTERY_CHEMISTRIES.contains(rawChemistry) ? rawChemistry : "NIMH_12V");

            double rawVolt = getDouble(row, "voltageV", -1.0);
            double clampedVolt = (!Double.isFinite(rawVolt) || rawVolt < 0.0)
                    ? -1.0
                    : Math.round(Math.min(30.0, rawVolt) * 100.0) / 100.0;
            rowMutated |= clampNumberCell(cellsObj, "voltageV", clampedVolt);

            double rawRes = getDouble(row, "internalResistanceMOhm", -1.0);
            double clampedRes = (!Double.isFinite(rawRes) || rawRes < 0.0)
                    ? -1.0
                    : Math.round(Math.min(5000.0, rawRes) * 10.0) / 10.0;
            rowMutated |= clampNumberCell(cellsObj, "internalResistanceMOhm", clampedRes);

            rowMutated |= clampNumberCell(cellsObj, "loadedVoltageV", clampOptionalVoltage(getDouble(row, "loadedVoltageV", -1.0)));
            rowMutated |= clampNumberCell(cellsObj, "postChargeVoltageV", clampOptionalVoltage(getDouble(row, "postChargeVoltageV", -1.0)));
            rowMutated |= clampNumberCell(cellsObj, "postMatchVoltageV", clampOptionalVoltage(getDouble(row, "postMatchVoltageV", -1.0)));

            double rawLoadCurr = getDouble(row, "loadTestCurrentA", -1.0);
            double clampedLoadCurr = (!Double.isFinite(rawLoadCurr) || rawLoadCurr < 0.0)
                    ? -1.0
                    : Math.round(Math.min(200.0, rawLoadCurr) * 100.0) / 100.0;
            rowMutated |= clampNumberCell(cellsObj, "loadTestCurrentA", clampedLoadCurr);

            double rawBaseIr = getDouble(row, "baselineIrMOhm", -1.0);
            double clampedBaseIr = (!Double.isFinite(rawBaseIr) || rawBaseIr < 0.0)
                    ? -1.0
                    : Math.round(Math.min(5000.0, rawBaseIr) * 10.0) / 10.0;
            rowMutated |= clampNumberCell(cellsObj, "baselineIrMOhm", clampedBaseIr);

            double rawChargeDur = getDouble(row, "lastChargeDurationMin", -1.0);
            int clampedChargeDur = (!Double.isFinite(rawChargeDur) || rawChargeDur < 0.0)
                    ? -1
                    : (int) Math.round(Math.min(600.0, rawChargeDur));
            rowMutated |= clampNumberCell(cellsObj, "lastChargeDurationMin", clampedChargeDur);

            double rawMah = getDouble(row, "lastChargedMah", -1.0);
            int clampedMah = (!Double.isFinite(rawMah) || rawMah < 0.0)
                    ? -1
                    : (int) Math.round(Math.min(10000.0, rawMah));
            rowMutated |= clampNumberCell(cellsObj, "lastChargedMah", clampedMah);

            double rawChargedAt = getDouble(row, "chargedAt", 0.0);
            long chargedAt = (Double.isFinite(rawChargedAt) && rawChargedAt >= 0.0) ? (long) Math.floor(rawChargedAt) : 0L;
            rowMutated |= clampNumberCell(cellsObj, "chargedAt", chargedAt);

            double rawMeasuredAt = getDouble(row, "lastMeasuredAt", 0.0);
            long lastMeasuredAt = (Double.isFinite(rawMeasuredAt) && rawMeasuredAt >= 0.0) ? (long) Math.floor(rawMeasuredAt) : 0L;
            rowMutated |= clampNumberCell(cellsObj, "lastMeasuredAt", lastMeasuredAt);

            rowMutated |= clampBooleanCell(cellsObj, "skippedCooldown", getBool(row, "skippedCooldown", false));

            int cycles = Math.max(0, Math.min(10000, getInt(row, "cycleCount", 0)));
            rowMutated |= clampNumberCell(cellsObj, "cycleCount", cycles);

            int cooldown = Math.max(0, Math.min(60, getInt(row, "cooldownMinutes", 15)));
            rowMutated |= clampNumberCell(cellsObj, "cooldownMinutes", cooldown);

            int chargeTarget = Math.max(10, Math.min(180, getInt(row, "chargeTargetMinutes", 45)));
            rowMutated |= clampNumberCell(cellsObj, "chargeTargetMinutes", chargeTarget);

            double rawChanged = getDouble(row, "statusChangedAt", 0.0);
            long changedAt = (Double.isFinite(rawChanged) && rawChanged >= 0.0) ? (long) Math.floor(rawChanged) : 0L;
            rowMutated |= clampNumberCell(cellsObj, "statusChangedAt", changedAt);

            boolean isDeleted = getBool(row, "isDeleted", false);
            rowMutated |= clampBooleanCell(cellsObj, "isDeleted", isDeleted);

            if (rowMutated) {
                trimStampHash(rowStamp);
                snapshotMutated = true;
            }

            long sortPriority = isDeleted ? -1L : changedAt;
            validEntries.add(Map.entry(rowId, sortPriority));
        }

        if (validEntries.size() > 64) {
            validEntries.sort((a, b) -> Long.compare(b.getValue(), a.getValue()));
            for (int i = 64; i < validEntries.size(); i++) {
                tableHandle.rowsObj().remove(validEntries.get(i).getKey());
            }
            snapshotMutated = true;
        }

        if (snapshotMutated) {
            trimStampHash(tableHandle.tableStamp());
            trimStampHash(tableHandle.tablesStamp());
        }
    }

    private static double clampOptionalVoltage(double rawVolt) {
        if (!Double.isFinite(rawVolt) || rawVolt < 0.0) return -1.0;
        return Math.round(Math.min(30.0, rawVolt) * 100.0) / 100.0;
    }

    private void sanitizePitOpsStateTable(String eventId, JsonElement persistedSnapshotEl) {
        Map<String, JsonElement> rawRows = extractRawTableRows(persistedSnapshotEl, "pit_ops_state");
        if (rawRows.isEmpty()) return;

        MutableTableHandle tableHandle = getOrCreateMutableTable(persistedSnapshotEl, "pit_ops_state");
        if (tableHandle == null) return;
        Map<String, JsonObject> plainRows = extractTableRows(persistedSnapshotEl, "pit_ops_state");

        boolean snapshotMutated = false;
        for (String rowId : new ArrayList<>(rawRows.keySet())) {
            if (!"ops".equals(rowId)) {
                tableHandle.rowsObj().remove(rowId);
                snapshotMutated = true;
                continue;
            }
            JsonObject row = plainRows.get(rowId);
            JsonElement rawRowEl = rawRows.get(rowId);
            if (row == null || rawRowEl == null || !rawRowEl.isJsonArray()) {
                tableHandle.rowsObj().remove(rowId);
                snapshotMutated = true;
                continue;
            }
            String rowEventId = getStr(row, "eventId", "").trim();
            if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) {
                tableHandle.rowsObj().remove(rowId);
                snapshotMutated = true;
                continue;
            }
            JsonArray rowStamp = rawRowEl.getAsJsonArray();
            if (rowStamp.size() < 1 || !rowStamp.get(0).isJsonObject()) {
                tableHandle.rowsObj().remove(rowId);
                snapshotMutated = true;
                continue;
            }
            JsonObject cellsObj = rowStamp.get(0).getAsJsonObject();
            boolean rowMutated = false;

            rowMutated |= clampStringCell(cellsObj, "eventId", eventId);
            rowMutated |= clampNumberCell(cellsObj, "targetTeamNumber",
                    Math.max(0, Math.min(999999, getInt(row, "targetTeamNumber", 0))));
            rowMutated |= clampNumberCell(cellsObj, "delayOffsetMin",
                    Math.max(-60, Math.min(180, getInt(row, "delayOffsetMin", 0))));
            rowMutated |= clampNumberCell(cellsObj, "manualCurrentMatchNum",
                    Math.max(0, Math.min(9999, getInt(row, "manualCurrentMatchNum", 0))));
            rowMutated |= clampNumberCell(cellsObj, "avgMatchIntervalMin",
                    Math.max(1, Math.min(60, getInt(row, "avgMatchIntervalMin", 7))));

            double rawManualEpoch = getDouble(row, "manualTargetEpochMs", 0.0);
            long manualEpoch = (Double.isFinite(rawManualEpoch) && rawManualEpoch >= 0.0) ? (long) Math.floor(rawManualEpoch) : 0L;
            rowMutated |= clampNumberCell(cellsObj, "manualTargetEpochMs", manualEpoch);

            boolean autoPredictEnabled = !row.has("autoPredictEnabled") || row.get("autoPredictEnabled").isJsonNull()
                    || getBool(row, "autoPredictEnabled", true);
            rowMutated |= clampBooleanCell(cellsObj, "autoPredictEnabled", autoPredictEnabled);

            rowMutated |= clampStringCell(cellsObj, "updatedBy", truncate(getStr(row, "updatedBy", "").trim(), 64));

            double rawUpdatedAt = getDouble(row, "updatedAt", 0.0);
            long updatedAt = (Double.isFinite(rawUpdatedAt) && rawUpdatedAt >= 0.0) ? (long) Math.floor(rawUpdatedAt) : 0L;
            rowMutated |= clampNumberCell(cellsObj, "updatedAt", updatedAt);

            if (rowMutated) {
                trimStampHash(rowStamp);
                snapshotMutated = true;
            }
        }

        if (snapshotMutated) {
            trimStampHash(tableHandle.tableStamp());
            trimStampHash(tableHandle.tablesStamp());
        }
    }

    private boolean clampStringCell(JsonObject cellsObj, String cellId, String targetVal) {
        JsonElement el = cellsObj.get(cellId);
        if (el != null && el.isJsonArray()) {
            JsonArray arr = el.getAsJsonArray();
            if (arr.size() >= 1 && arr.get(0).isJsonPrimitive() && arr.get(0).getAsJsonPrimitive().isString()) {
                if (Objects.equals(arr.get(0).getAsString(), targetVal)) {
                    return false;
                }
            }
            if (arr.size() >= 1) {
                arr.set(0, gson.toJsonTree(targetVal));
            } else {
                arr.add(targetVal);
            }
            trimStampHash(arr);
            return true;
        }
        JsonArray created = new JsonArray();
        created.add(targetVal);
        created.add("");
        cellsObj.add(cellId, created);
        return true;
    }

    private boolean clampNumberCell(JsonObject cellsObj, String cellId, Number targetVal) {
        JsonElement el = cellsObj.get(cellId);
        if (el != null && el.isJsonArray()) {
            JsonArray arr = el.getAsJsonArray();
            if (arr.size() >= 1 && arr.get(0).isJsonPrimitive() && arr.get(0).getAsJsonPrimitive().isNumber()) {
                double existing = arr.get(0).getAsDouble();
                if (Double.compare(existing, targetVal.doubleValue()) == 0) {
                    return false;
                }
            }
            if (arr.size() >= 1) {
                arr.set(0, gson.toJsonTree(targetVal));
            } else {
                arr.add(targetVal);
            }
            trimStampHash(arr);
            return true;
        }
        JsonArray created = new JsonArray();
        created.add(targetVal);
        created.add("");
        cellsObj.add(cellId, created);
        return true;
    }

    private boolean clampBooleanCell(JsonObject cellsObj, String cellId, boolean targetVal) {
        JsonElement el = cellsObj.get(cellId);
        if (el != null && el.isJsonArray()) {
            JsonArray arr = el.getAsJsonArray();
            if (arr.size() >= 1 && arr.get(0).isJsonPrimitive() && arr.get(0).getAsJsonPrimitive().isBoolean()) {
                if (arr.get(0).getAsBoolean() == targetVal) {
                    return false;
                }
            }
            if (arr.size() >= 1) {
                arr.set(0, gson.toJsonTree(targetVal));
            } else {
                arr.add(targetVal);
            }
            trimStampHash(arr);
            return true;
        }
        JsonArray created = new JsonArray();
        created.add(targetVal);
        created.add("");
        cellsObj.add(cellId, created);
        return true;
    }

    /**
     * Unwraps TinyBase MergeableContent JSON for a given tableId into plain { rowId -> { cellId: primitive } }.
     * TinyBase format: [ [ { tableId: [ { rowId: [ { cellId: [val, hlc?, hash?] }, ... ] }, ... ] }, ... ], values ]
     */
    public static Map<String, JsonObject> extractTableRows(JsonElement snapshotEl, String tableId) {
        Map<String, JsonObject> out = new LinkedHashMap<>();
        if (snapshotEl == null || !snapshotEl.isJsonArray()) return out;
        JsonArray root = snapshotEl.getAsJsonArray();
        if (root.size() < 1 || !root.get(0).isJsonArray()) return out;

        JsonArray tablesStamp = root.get(0).getAsJsonArray();
        if (tablesStamp.size() < 1 || !tablesStamp.get(0).isJsonObject()) return out;

        JsonObject tablesObj = tablesStamp.get(0).getAsJsonObject();
        JsonElement tableEl = tablesObj.get(tableId);
        if (tableEl == null || !tableEl.isJsonArray()) return out;

        JsonArray tableStamp = tableEl.getAsJsonArray();
        if (tableStamp.size() < 1 || !tableStamp.get(0).isJsonObject()) return out;

        JsonObject rowsObj = tableStamp.get(0).getAsJsonObject();
        for (Map.Entry<String, JsonElement> rowEntry : rowsObj.entrySet()) {
            if (!rowEntry.getValue().isJsonArray()) continue;
            JsonArray rowStamp = rowEntry.getValue().getAsJsonArray();
            if (rowStamp.size() < 1 || !rowStamp.get(0).isJsonObject()) continue;

            JsonObject cellsRaw = rowStamp.get(0).getAsJsonObject();
            JsonObject plainRow = new JsonObject();
            for (Map.Entry<String, JsonElement> cellEntry : cellsRaw.entrySet()) {
                JsonElement cellValEl = cellEntry.getValue();
                if (cellValEl != null && cellValEl.isJsonArray()) {
                    JsonArray cellStamp = cellValEl.getAsJsonArray();
                    if (cellStamp.size() >= 1 && !cellStamp.get(0).isJsonNull()) {
                        plainRow.add(cellEntry.getKey(), cellStamp.get(0));
                    }
                } else if (cellValEl != null && cellValEl.isJsonPrimitive()) {
                    plainRow.add(cellEntry.getKey(), cellValEl);
                }
            }
            out.put(rowEntry.getKey(), plainRow);
        }
        return out;
    }

    private int projectPitAndPhotos(
            Handle handle,
            String eventId,
            JsonElement snapshotEl,
            Map<String, List<String>> dirtyRows,
            boolean projectAll,
            Set<String> rejectedPitRowIds
    ) {
        Map<String, JsonObject> pitRows = extractTableRows(snapshotEl, "pit_records");
        Map<String, JsonObject> photoRows = extractTableRows(snapshotEl, "pit_photo_keys");

        Map<Integer, TreeSet<String>> activePhotoKeysByTeam = new HashMap<>();
        for (Map.Entry<String, JsonObject> entry : photoRows.entrySet()) {
            JsonObject row = entry.getValue();
            if (!getBool(row, "active", false)) continue;
            int teamNum = getInt(row, "teamNumber", parseTeamPrefix(entry.getKey()));
            String photoKey = getStr(row, "photoKey", "");
            if (teamNum > 0 && !photoKey.isEmpty()) {
                activePhotoKeysByTeam.computeIfAbsent(teamNum, k -> new TreeSet<>()).add(photoKey);
            }
        }

        Set<Integer> targetTeams = new LinkedHashSet<>();
        if (projectAll) {
            for (Map.Entry<String, JsonObject> entry : pitRows.entrySet()) {
                int teamNum = getInt(entry.getValue(), "teamNumber", parseIntSafe(entry.getKey(), 0));
                if (teamNum > 0) targetTeams.add(teamNum);
            }
            for (Integer teamNum : activePhotoKeysByTeam.keySet()) {
                if (teamNum > 0) targetTeams.add(teamNum);
            }
        } else if (dirtyRows != null) {
            List<String> dirtyPitIds = dirtyRows.get("pit_records");
            if (dirtyPitIds != null) {
                for (String rid : dirtyPitIds) {
                    JsonObject row = pitRows.get(rid);
                    int teamNum = row != null ? getInt(row, "teamNumber", parseIntSafe(rid, 0)) : parseIntSafe(rid, 0);
                    if (teamNum > 0) targetTeams.add(teamNum);
                }
            }
            List<String> dirtyPhotoIds = dirtyRows.get("pit_photo_keys");
            if (dirtyPhotoIds != null) {
                for (String rid : dirtyPhotoIds) {
                    JsonObject row = photoRows.get(rid);
                    int teamNum = row != null ? getInt(row, "teamNumber", parseTeamPrefix(rid)) : parseTeamPrefix(rid);
                    if (teamNum > 0) targetTeams.add(teamNum);
                }
            }
        }

        int count = 0;
        for (int teamNum : targetTeams) {
            if (rejectedPitRowIds != null && rejectedPitRowIds.contains(String.valueOf(teamNum))) {
                continue;
            }
            JsonObject row = pitRows.get(String.valueOf(teamNum));
            if (row == null) {
                for (JsonObject candidate : pitRows.values()) {
                    if (getInt(candidate, "teamNumber", 0) == teamNum) {
                        row = candidate;
                        break;
                    }
                }
            }

            List<String> photoKeys = new ArrayList<>(
                    activePhotoKeysByTeam.getOrDefault(teamNum, new TreeSet<>()));
            String photoKeysJson = gson.toJson(photoKeys);

            if (row != null) {
                String rowEventId = getStr(row, "eventId", eventId);
                if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) continue;

                String defaultId = eventId + "_pit_" + teamNum;
                String candidateId = nonBlankOr(getStr(row, "id", ""), defaultId);
                int incomingVersion = Math.max(1, getInt(row, "version", 1));
                Integer existingPitVersion = handle.createQuery(
                                "SELECT version FROM pit_scouting_records WHERE event_id = :eventId AND team_number = :teamNumber LIMIT 1")
                        .bind("eventId", eventId)
                        .bind("teamNumber", teamNum)
                        .mapTo(Integer.class)
                        .findFirst()
                        .orElse(null);
                if (existingPitVersion != null && incomingVersion < Math.max(1, existingPitVersion)) {
                    continue;
                }
                String id = resolveSafeCompositeRowPk(
                        handle,
                        "pit_scouting_records",
                        candidateId,
                        defaultId,
                        eventId,
                        "event_id = :eventId AND team_number = :teamNumber",
                        Map.of("eventId", eventId, "teamNumber", teamNum)
                );
                String scoutId = nonBlankOr(getStr(row, "scoutId", ""), "crdt_sync");
                String scoutName = truncate(nonBlankOr(getStr(row, "scoutName", ""), "Scout"), 50);
                String robotName = truncateNullable(getStrOrNull(row, "robotName"), 100);
                String drivetrain = truncate(nonBlankOr(getStr(row, "drivetrainType", ""), "mecanum"), 30);

                PitScoutingRecord pitRec = new PitScoutingRecord();
                pitRec.setId(id);
                pitRec.setEventId(eventId);
                pitRec.setTeamNumber(teamNum);
                pitRec.setScoutId(scoutId);
                pitRec.setScoutName(scoutName);
                pitRec.setRobotName(robotName);
                pitRec.setDrivetrainType(drivetrain);
                pitRec.setWeightLbs(getDouble(row, "weightLbs", 0.0));
                pitRec.setChassisSize(getStr(row, "chassisSize", ""));
                pitRec.setOdometryType(truncate(nonBlankOr(getStr(row, "odometryType", ""), "none"), 30));
                pitRec.setBallCompatibility(truncate(nonBlankOr(getStr(row, "ballCompatibility", ""), "universal"), 30));
                pitRec.setLauncherType(truncate(getStr(row, "launcherType", ""), 100));
                pitRec.setFlowerMechanism(truncate(getStr(row, "flowerMechanism", ""), 100));
                pitRec.setClaimedAutoStrategy(getStr(row, "claimedAutoStrategy", ""));
                pitRec.setClaimedAutoScore(getInt(row, "claimedAutoScore", 0));
                pitRec.setClaimedTeleopCycles(getInt(row, "claimedTeleopCycles", 0));
                pitRec.setClaimedTeleopScore(getInt(row, "claimedTeleopScore", 0));
                pitRec.setClaimedTeleopPark(getBool(row, "claimedTeleopPark", false));
                pitRec.setClaimedFlowerNectars(getInt(row, "claimedFlowerNectars", 0));
                pitRec.setClaimedFlowerBottomBonus(getInt(row, "claimedFlowerBottomBonus", 0));
                pitRec.setClaimedFlowerPollens(getInt(row, "claimedFlowerPollens", 0));
                pitRec.setClaimedGardenBalls(getInt(row, "claimedGardenBalls", 0));
                pitRec.setClaimedEndgameScore(getInt(row, "claimedEndgameScore", 0));
                pitRec.setClaimedTotalScore(getInt(row, "claimedTotalScore", 0));
                PitScoutRoutes.normalizePitRecord(pitRec);

                handle.createUpdate("""
                        MERGE INTO pit_scouting_records (
                            id, event_id, team_number, scout_id, scout_name, robot_name,
                            drivetrain_type, weight_lbs, chassis_size, odometry_type,
                            ball_compatibility, launcher_type, flower_mechanism, has_color_sensor,
                            has_descore_mech, has_apriltag_vision,
                            claimed_auto_strategy, claimed_auto_score, claimed_teleop_cycles, claimed_teleop_score,
                            claimed_teleop_park, claimed_flower_nectars, claimed_flower_bottom_bonus,
                            claimed_flower_pollens, claimed_garden_balls,
                            claimed_endgame_score, claimed_total_score,
                            photo_keys, version, is_deleted, raw_data, updated_at
                        ) KEY (event_id, team_number)
                        VALUES (
                            :id, :eventId, :teamNumber, :scoutId, :scoutName, :robotName,
                            :drivetrainType, :weightLbs, :chassisSize, :odometryType,
                            :ballCompatibility, :launcherType, :flowerMechanism, :hasColorSensor,
                            :hasDescoreMech, :hasApriltagVision,
                            :claimedAutoStrategy, :claimedAutoScore, :claimedTeleopCycles, :claimedTeleopScore,
                            :claimedTeleopPark, :claimedFlowerNectars, :claimedFlowerBottomBonus,
                            :claimedFlowerPollens, :claimedGardenBalls,
                            :claimedEndgameScore, :claimedTotalScore,
                            :photoKeys, :version, :isDeleted, :rawData, CURRENT_TIMESTAMP
                        )
                        """)
                        .bind("id", id)
                        .bind("eventId", eventId)
                        .bind("teamNumber", teamNum)
                        .bind("scoutId", scoutId)
                        .bind("scoutName", scoutName)
                        .bind("robotName", robotName)
                        .bind("drivetrainType", truncate(pitRec.getDrivetrainType(), 30))
                        .bind("weightLbs", pitRec.getWeightLbs())
                        .bind("chassisSize", truncate(pitRec.getChassisSize(), 64))
                        .bind("odometryType", truncate(pitRec.getOdometryType(), 30))
                        .bind("ballCompatibility", truncate(pitRec.getBallCompatibility(), 30))
                        .bind("launcherType", truncate(pitRec.getLauncherType(), 100))
                        .bind("flowerMechanism", truncate(pitRec.getFlowerMechanism(), 100))
                        .bind("hasColorSensor", getBool(row, "hasColorSensor", false))
                        .bind("hasDescoreMech", getBool(row, "hasDescoreMech", false))
                        .bind("hasApriltagVision", getBool(row, "hasApriltagVision", false))
                        .bind("claimedAutoStrategy", pitRec.getClaimedAutoStrategy())
                        .bind("claimedAutoScore", pitRec.getClaimedAutoScore())
                        .bind("claimedTeleopCycles", pitRec.getClaimedTeleopCycles())
                        .bind("claimedTeleopScore", pitRec.getClaimedTeleopScore())
                        .bind("claimedTeleopPark", pitRec.isClaimedTeleopPark())
                        .bind("claimedFlowerNectars", pitRec.getClaimedFlowerNectars())
                        .bind("claimedFlowerBottomBonus", pitRec.getClaimedFlowerBottomBonus())
                        .bind("claimedFlowerPollens", pitRec.getClaimedFlowerPollens())
                        .bind("claimedGardenBalls", pitRec.getClaimedGardenBalls())
                        .bind("claimedEndgameScore", pitRec.getClaimedEndgameScore())
                        .bind("claimedTotalScore", pitRec.getClaimedTotalScore())
                        .bind("photoKeys", photoKeysJson)
                        .bind("version", incomingVersion)
                        .bind("isDeleted", getBool(row, "isDeleted", false))
                        .bind("rawData", getStrOrNull(row, "rawDataJson"))
                        .execute();
                count++;
            } else {
                int updated = handle.createUpdate(
                                "UPDATE pit_scouting_records SET photo_keys = :photoKeys, updated_at = CURRENT_TIMESTAMP " +
                                "WHERE event_id = :eventId AND team_number = :teamNumber")
                        .bind("photoKeys", photoKeysJson)
                        .bind("eventId", eventId)
                        .bind("teamNumber", teamNum)
                        .execute();
                if (updated > 0) count++;
            }
        }
        return count;
    }

    private int projectTeamTags(
            Handle handle,
            String eventId,
            String callerUserId,
            boolean enforceNonHostRules,
            JsonElement snapshotEl,
            Map<String, List<String>> dirtyRows,
            boolean projectAll,
            Set<String> rejectedTagRowIds
    ) {
        Map<String, JsonObject> rows = extractTableRows(snapshotEl, "team_tags");
        Set<String> targetRowIds = collectTargetRowIds(rows, dirtyRows, "team_tags", projectAll);
        int count = 0;

        for (String rowId : targetRowIds) {
            if (rejectedTagRowIds != null && rejectedTagRowIds.contains(rowId)) {
                continue;
            }
            JsonObject row = rows.get(rowId);
            if (row == null) continue;
            String rowEventId = getStr(row, "eventId", eventId);
            if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) continue;

            int teamNumber = getInt(row, "teamNumber", parseTeamPrefix(rowId));
            String rawTag = getStr(row, "tag", "");
            if (rawTag.isEmpty()) {
                int idx = rowId.indexOf("::");
                if (idx >= 0 && idx + 2 < rowId.length()) {
                    rawTag = rowId.substring(idx + 2);
                }
            }
            if (teamNumber <= 0 || rawTag.isEmpty()) continue;

            String normalizedTag = truncate(normalizeTag(rawTag), 30);
            if (enforceNonHostRules && !isValidTeamTagName(normalizedTag)) continue;
            String defaultId = eventId + "_tag_" + teamNumber + "_" + normalizedTag;
            String candidateId = nonBlankOr(getStr(row, "id", ""), defaultId);
            boolean active = getBool(row, "active", true);

            if (!active) {
                if (enforceNonHostRules) {
                    String existingCreator = handle.createQuery(
                                    "SELECT created_by FROM team_tags WHERE event_id = :eventId AND " +
                                    "((team_number = :teamNumber AND LOWER(tag) = LOWER(:tag)) OR id = :id) LIMIT 1")
                            .bind("eventId", eventId)
                            .bind("teamNumber", teamNumber)
                            .bind("tag", normalizedTag)
                            .bind("id", candidateId)
                            .mapTo(String.class)
                            .findFirst()
                            .orElse(null);
                    if (existingCreator != null && !Objects.equals(existingCreator.trim(), callerUserId)) {
                        continue;
                    }
                    if (existingCreator == null) {
                        continue;
                    }
                }
                handle.createUpdate(
                                "DELETE FROM team_tags WHERE event_id = :eventId AND " +
                                "((team_number = :teamNumber AND LOWER(tag) = LOWER(:tag)) OR id = :id)")
                        .bind("eventId", eventId)
                        .bind("teamNumber", teamNumber)
                        .bind("tag", normalizedTag)
                        .bind("id", candidateId)
                        .execute();
                count++;
                continue;
            }

            String id = resolveSafeCompositeRowPk(
                    handle,
                    "team_tags",
                    candidateId,
                    defaultId,
                    eventId,
                    "event_id = :eventId AND team_number = :teamNumber AND tag = :tag",
                    Map.of("eventId", eventId, "teamNumber", teamNumber, "tag", normalizedTag)
            );

            String color = truncate(nonBlankOr(getStr(row, "color", ""), "blue"), 16);
            boolean isPreset = !enforceNonHostRules && getBool(row, "isPreset", false);
            String createdBy = getStrOrNull(row, "createdBy");
            if (enforceNonHostRules && (createdBy == null || createdBy.isBlank())) {
                createdBy = callerUserId;
            }

            handle.createUpdate("""
                    MERGE INTO team_tags (id, event_id, team_number, tag, color, is_preset, created_by, updated_at)
                    KEY (event_id, team_number, tag)
                    VALUES (:id, :eventId, :teamNumber, :tag, :color, :isPreset, :createdBy, CURRENT_TIMESTAMP)
                    """)
                    .bind("id", id)
                    .bind("eventId", eventId)
                    .bind("teamNumber", teamNumber)
                    .bind("tag", normalizedTag)
                    .bind("color", color)
                    .bind("isPreset", isPreset)
                    .bind("createdBy", createdBy)
                    .execute();
            count++;
        }
        return count;
    }

    private int projectCustomFields(
            Handle handle,
            String eventId,
            JsonElement snapshotEl,
            Map<String, List<String>> dirtyRows,
            boolean projectAll
    ) {
        Map<String, JsonObject> rows = extractTableRows(snapshotEl, "custom_fields");
        Set<String> targetRowIds = collectTargetRowIds(rows, dirtyRows, "custom_fields", projectAll);
        if (targetRowIds.isEmpty()) return 0;

        // Compute dense integer order_seq sorted deterministically by orderKey across active rows
        List<Map.Entry<String, JsonObject>> sortedAll = new ArrayList<>(rows.entrySet());
        sortedAll.sort((a, b) -> {
            String ka = getStr(a.getValue(), "orderKey", String.format("%06d", getInt(a.getValue(), "orderSeq", 0)));
            String kb = getStr(b.getValue(), "orderKey", String.format("%06d", getInt(b.getValue(), "orderSeq", 0)));
            int cmp = ka.compareTo(kb);
            return cmp != 0 ? cmp : a.getKey().compareTo(b.getKey());
        });
        Map<String, Integer> computedOrderSeq = new HashMap<>();
        int seq = 1;
        for (Map.Entry<String, JsonObject> e : sortedAll) {
            int explicit = getInt(e.getValue(), "orderSeq", 0);
            computedOrderSeq.put(e.getKey(), explicit > 0 ? explicit : seq);
            seq++;
        }

        int count = 0;
        for (String rowId : targetRowIds) {
            JsonObject row = rows.get(rowId);
            if (row == null) continue;
            String rowEventId = getStr(row, "eventId", eventId);
            if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) continue;

            String id = nonBlankOr(getStr(row, "id", ""), rowId);
            boolean isDeleted = getBool(row, "isDeleted", false);

            if (isDeleted) {
                handle.createUpdate("DELETE FROM event_custom_fields WHERE id = :id AND event_id = :eventId")
                        .bind("id", id)
                        .bind("eventId", eventId)
                        .execute();
                count++;
                continue;
            }

            String target = truncate(nonBlankOr(getStr(row, "target", ""), "MATCH").toUpperCase(Locale.ROOT), 30);
            String phase = truncate(nonBlankOr(getStr(row, "phase", ""), "overall").toLowerCase(Locale.ROOT), 30);
            String name = truncate(nonBlankOr(getStr(row, "name", ""), "Field"), 100);
            String fieldKey = truncate(nonBlankOr(getStr(row, "fieldKey", ""), "field_" + Math.abs(id.hashCode())).toLowerCase(Locale.ROOT), 100);
            String fieldType = truncate(nonBlankOr(getStr(row, "fieldType", ""), "text").toLowerCase(Locale.ROOT), 30);
            String description = truncateNullable(getStrOrNull(row, "description"), 300);
            String configJson = getStrOrNull(row, "configJson");
            String aggregationMode = truncate(nonBlankOr(getStr(row, "aggregationMode", ""), "avg").toLowerCase(Locale.ROOT), 30);
            String displayFormat = truncate(nonBlankOr(getStr(row, "displayFormat", ""), "number").toLowerCase(Locale.ROOT), 30);

            String formulaExpr = null;
            String dependenciesJson = null;
            if ("formula".equals(fieldType)) {
                String rawFormula = getStrOrNull(row, "formulaExpr");
                if (rawFormula != null && !rawFormula.isBlank()) {
                    // Validate syntax/injection/DoS/namespace only; allow cyclic dependencies from offline CRDT merges
                    FormulaValidator.ValidationResult valRes = FormulaValidator.validate(rawFormula, target);
                    if (valRes.isValid()) {
                        formulaExpr = rawFormula;
                        dependenciesJson = gson.toJson(valRes.getDependencies());
                    }
                }
            }

            // Cross-event guard: never allow a CRDT snapshot for event B to hijack an existing custom field id owned by event A.
            String existingOwnerEventId = handle.createQuery("SELECT event_id FROM event_custom_fields WHERE id = :id LIMIT 1")
                    .bind("id", id)
                    .mapTo(String.class)
                    .findFirst()
                    .orElse(null);
            if (existingOwnerEventId != null && !eventId.equals(existingOwnerEventId)) {
                continue;
            }

            handle.createUpdate(
                            "DELETE FROM event_custom_fields WHERE event_id = :eventId AND target = :target AND field_key = :fieldKey AND id <> :id")
                    .bind("eventId", eventId)
                    .bind("target", target)
                    .bind("fieldKey", fieldKey)
                    .bind("id", id)
                    .execute();

            handle.createUpdate("""
                    MERGE INTO event_custom_fields (
                        id, event_id, target, phase, name, field_key, field_type,
                        required, default_val, options_json, min_val, max_val, step_val,
                        unit, description, config_json, formula_expr, aggregation_mode,
                        display_format, dependencies_json, order_seq, is_active, updated_at
                    ) KEY (id)
                    VALUES (
                        :id, :eventId, :target, :phase, :name, :fieldKey, :fieldType,
                        :required, :defaultVal, :optionsJson, :minVal, :maxVal, :stepVal,
                        :unit, :description, :configJson, :formulaExpr, :aggregationMode,
                        :displayFormat, :dependenciesJson, :orderSeq, :isActive, CURRENT_TIMESTAMP
                    )
                    """)
                    .bind("id", id)
                    .bind("eventId", eventId)
                    .bind("target", target)
                    .bind("phase", phase)
                    .bind("name", name)
                    .bind("fieldKey", fieldKey)
                    .bind("fieldType", fieldType)
                    .bind("required", getBool(row, "required", false))
                    .bind("defaultVal", getStrOrNull(row, "defaultVal"))
                    .bind("optionsJson", getStrOrNull(row, "optionsJson"))
                    .bind("minVal", getNullableDouble(row, "minVal"))
                    .bind("maxVal", getNullableDouble(row, "maxVal"))
                    .bind("stepVal", getNullableDouble(row, "stepVal"))
                    .bind("unit", truncateNullable(getStrOrNull(row, "unit"), 30))
                    .bind("description", description)
                    .bind("configJson", configJson)
                    .bind("formulaExpr", formulaExpr)
                    .bind("aggregationMode", aggregationMode)
                    .bind("displayFormat", displayFormat)
                    .bind("dependenciesJson", dependenciesJson)
                    .bind("orderSeq", computedOrderSeq.getOrDefault(rowId, getInt(row, "orderSeq", 1)))
                    .bind("isActive", getBool(row, "isActive", true))
                    .execute();
            count++;
        }
        return count;
    }

    private int projectSchedules(
            Handle handle,
            String eventId,
            JsonElement snapshotEl,
            Map<String, List<String>> dirtyRows,
            boolean projectAll
    ) {
        Map<String, JsonObject> rows = extractTableRows(snapshotEl, "schedules");
        Set<String> targetRowIds = collectTargetRowIds(rows, dirtyRows, "schedules", projectAll);
        int count = 0;

        for (String rowId : targetRowIds) {
            JsonObject row = rows.get(rowId);
            if (row == null) continue;
            String rowEventId = getStr(row, "eventId", eventId);
            if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) continue;

            int matchNumber = getInt(row, "matchNumber", 0);
            if (matchNumber <= 0) continue;
            String level = normalizeScheduleLevel(getStr(row, "tournamentLevel", ""));
            int series = "PLAYOFF".equals(level) ? Math.max(0, getInt(row, "series", 0)) : 0;
            String description = truncateNullable(getStrOrNull(row, "description"), 120);
            if (description != null && description.isBlank()) description = null;
            boolean isDeleted = getBool(row, "isDeleted", false);

            if (isDeleted) {
                handle.createUpdate(
                                "DELETE FROM match_schedules WHERE event_id = :eventId AND match_number = :matchNumber AND tournament_level = :tournamentLevel AND series = :series")
                        .bind("eventId", eventId)
                        .bind("matchNumber", matchNumber)
                        .bind("tournamentLevel", level)
                        .bind("series", series)
                        .execute();
                count++;
                continue;
            }

            String defaultId = series > 0
                    ? eventId + "_" + level + "_S" + series + "_" + matchNumber
                    : eventId + "_" + level + "_" + matchNumber;
            String candidateId = nonBlankOr(getStr(row, "id", ""), defaultId);
            String id = resolveSafeCompositeRowPk(
                    handle,
                    "match_schedules",
                    candidateId,
                    defaultId,
                    eventId,
                    "event_id = :eventId AND match_number = :matchNumber AND tournament_level = :tournamentLevel AND series = :series",
                    Map.of("eventId", eventId, "matchNumber", matchNumber, "tournamentLevel", level, "series", series)
            );
            handle.createUpdate("""
                    MERGE INTO match_schedules (id, event_id, match_number, tournament_level, series, description, red1, red2, blue1, blue2, created_at)
                    KEY (event_id, match_number, tournament_level, series)
                    VALUES (:id, :eventId, :matchNumber, :tournamentLevel, :series, :description, :red1, :red2, :blue1, :blue2, CURRENT_TIMESTAMP)
                    """)
                    .bind("id", id)
                    .bind("eventId", eventId)
                    .bind("matchNumber", matchNumber)
                    .bind("tournamentLevel", level)
                    .bind("series", series)
                    .bind("description", description)
                    .bind("red1", getInt(row, "red1", 0))
                    .bind("red2", getInt(row, "red2", 0))
                    .bind("blue1", getInt(row, "blue1", 0))
                    .bind("blue2", getInt(row, "blue2", 0))
                    .execute();
            count++;
        }
        return count;
    }

    private int projectAssignments(
            Handle handle,
            String eventId,
            JsonElement snapshotEl,
            Map<String, List<String>> dirtyRows,
            boolean projectAll
    ) {
        Map<String, JsonObject> rows = extractTableRows(snapshotEl, "assignments");
        Set<String> targetRowIds = collectTargetRowIds(rows, dirtyRows, "assignments", projectAll);
        int count = 0;

        for (String rowId : targetRowIds) {
            JsonObject row = rows.get(rowId);
            if (row == null) continue;
            String rowEventId = getStr(row, "eventId", eventId);
            if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) continue;

            int matchNumber = getInt(row, "matchNumber", 0);
            String station = truncate(getStr(row, "station", ""), 10);
            if (matchNumber <= 0 || station.isEmpty()) continue;

            String level = normalizeScheduleLevel(getStr(row, "tournamentLevel", ""));
            int series = "PLAYOFF".equals(level) ? Math.max(0, getInt(row, "series", 0)) : 0;
            boolean isDeleted = getBool(row, "isDeleted", false);

            if (isDeleted) {
                handle.createUpdate(
                                "DELETE FROM scout_assignments WHERE event_id = :eventId AND match_number = :matchNumber AND tournament_level = :tournamentLevel AND series = :series AND station = :station")
                        .bind("eventId", eventId)
                        .bind("matchNumber", matchNumber)
                        .bind("tournamentLevel", level)
                        .bind("series", series)
                        .bind("station", station)
                        .execute();
                count++;
                continue;
            }

            String defaultId = series > 0
                    ? eventId + "_" + level + "_S" + series + "_" + matchNumber + "_" + station
                    : eventId + "_" + level + "_" + matchNumber + "_" + station;
            String candidateId = nonBlankOr(getStr(row, "id", ""), defaultId);
            String id = resolveSafeCompositeRowPk(
                    handle,
                    "scout_assignments",
                    candidateId,
                    defaultId,
                    eventId,
                    "event_id = :eventId AND match_number = :matchNumber AND tournament_level = :tournamentLevel AND series = :series AND station = :station",
                    Map.of("eventId", eventId, "matchNumber", matchNumber, "tournamentLevel", level, "series", series, "station", station)
            );
            String scoutId = getStrOrNull(row, "scoutId");
            if (scoutId != null && scoutId.isBlank()) scoutId = null;
            String scoutName = truncateNullable(getStrOrNull(row, "scoutName"), 50);
            if (scoutName != null && scoutName.isBlank()) scoutName = null;

            handle.createUpdate("""
                    MERGE INTO scout_assignments (
                        id, event_id, match_number, tournament_level, series, station, team_number, scout_id, scout_name, updated_at
                    ) KEY (event_id, match_number, tournament_level, series, station)
                    VALUES (:id, :eventId, :matchNumber, :tournamentLevel, :series, :station, :teamNumber, :scoutId, :scoutName, CURRENT_TIMESTAMP)
                    """)
                    .bind("id", id)
                    .bind("eventId", eventId)
                    .bind("matchNumber", matchNumber)
                    .bind("tournamentLevel", level)
                    .bind("series", series)
                    .bind("station", station)
                    .bind("teamNumber", getInt(row, "teamNumber", 0))
                    .bind("scoutId", scoutId)
                    .bind("scoutName", scoutName)
                    .execute();
            count++;
        }
        return count;
    }

    private static String normalizeScheduleLevel(String raw) {
        if (raw == null || raw.isBlank()) {
            return "QUALIFICATION";
        }
        String upper = raw.trim().toUpperCase(Locale.ROOT);
        if ("PLAYOFF".equals(upper) || "SEMIFINAL".equals(upper) || "FINAL".equals(upper) || "ELIM".equals(upper) || "ELIMINATION".equals(upper)) {
            return "PLAYOFF";
        }
        if ("QUAL".equals(upper) || "QUALIFICATION".equals(upper)) {
            return "QUALIFICATION";
        }
        return truncate(upper, 20);
    }

    private int projectScoutingRecords(
            Handle handle,
            String eventId,
            String callerUserId,
            boolean isHost,
            JsonElement snapshotEl,
            Map<String, List<String>> dirtyRows,
            boolean projectAll,
            Set<String> preRejectedRowIds
    ) {
        Map<String, JsonObject> rows = extractTableRows(snapshotEl, "scouting_records");
        Set<String> targetRowIds = collectTargetRowIds(rows, dirtyRows, "scouting_records", projectAll);
        String eventHostId = isHost ? null : queryEventHostId(handle, eventId);
        EcdsaRecordVerifier.KeyBindings[] cachedBindingsHolder = new EcdsaRecordVerifier.KeyBindings[1];
        int count = 0;

        for (String rowId : targetRowIds) {
            if (preRejectedRowIds != null && preRejectedRowIds.contains(rowId)) {
                continue;
            }
            JsonObject row = rows.get(rowId);
            if (row == null) continue;
            String rowEventId = getStr(row, "eventId", eventId);
            if (!rowEventId.isEmpty() && !eventId.equals(rowEventId)) continue;

            String id = nonBlankOr(getStr(row, "id", ""), rowId);
            int matchNumber = getInt(row, "matchNumber", 0);
            int teamNumber = getInt(row, "teamNumber", 0);
            if (id.isEmpty() || matchNumber <= 0 || teamNumber <= 0) continue;

            ScoutingRecord candidate = toCandidateScoutingRecord(id, eventId, row);
            ScoutingRecord existing = queryExistingScoutingRecord(handle, id);
            if (existing != null && !Objects.equals(existing.getEventId(), eventId)) {
                continue;
            }
            if (!isHost && !isNonHostScoutingRowAuthorized(handle, eventId, eventHostId, callerUserId, rowId, row, cachedBindingsHolder)) {
                continue;
            }

            String rawScoutId = candidate.getScoutId();
            int autoScore = candidate.getAutoScore();
            int teleopScore = candidate.getTeleopScore();
            int endgameScore = candidate.getEndgameScore();
            int totalScore = candidate.getTotalScore();
            String notes = candidate.getNotes();
            String rawDataJson = candidate.getRawData();
            boolean isBroken = candidate.getIsBroken();
            boolean isDeleted = candidate.isDeleted();
            String authorPubKey = candidate.getAuthorPubKey();
            String authorSig = candidate.getAuthorSig();
            String hostSig = candidate.getHostSig();

            int incomingVersion = Math.max(1, getInt(row, "version", 1));
            // 为什么仅拦截严格 `<` 而放行 `>=`：跳过落后版本防止陈旧 CRDT 投影覆盖已通过 REST 编辑/改名递增的行，
            // 同时允许同版本号合并（例如 Pit 行在不同设备合并不同字段后重新投影）。
            if (existing != null && incomingVersion < Math.max(1, existing.getVersion())) {
                continue;
            }

            String scoutId = nonBlankOr(rawScoutId, "crdt_sync");
            String scoutName = truncate(nonBlankOr(getStr(row, "scoutName", ""), "Scout"), 50);

            if (!"crdt_sync".equals(scoutId)) {
                Integer userExists = handle.createQuery("SELECT COUNT(*) FROM users WHERE id = :id")
                        .bind("id", scoutId)
                        .mapTo(Integer.class)
                        .findFirst()
                        .orElse(0);
                if (userExists == null || userExists == 0) {
                    handle.createUpdate("INSERT INTO users (id, username, password) VALUES (:id, :username, '')")
                            .bind("id", scoutId)
                            .bind("username", scoutName)
                            .execute();
                }
            }

            handle.createUpdate("""
                    MERGE INTO scouting_records (
                        id, event_id, scout_id, scout_name, match_number, team_number,
                        auto_score, teleop_score, endgame_score, total_score,
                        notes, raw_data, sync_status, is_broken, version, is_deleted,
                        author_pub_key, author_sig, host_sig, updated_at
                    ) KEY (id)
                    VALUES (
                        :id, :eventId, :scoutId, :scoutName, :matchNumber, :teamNumber,
                        :autoScore, :teleopScore, :endgameScore, :totalScore,
                        :notes, :rawData, 'SYNCED', :isBroken, :version, :isDeleted,
                        :authorPubKey, :authorSig, :hostSig, CURRENT_TIMESTAMP
                    )
                    """)
                    .bind("id", id)
                    .bind("eventId", eventId)
                    .bind("scoutId", scoutId)
                    .bind("scoutName", scoutName)
                    .bind("matchNumber", matchNumber)
                    .bind("teamNumber", teamNumber)
                    .bind("autoScore", autoScore)
                    .bind("teleopScore", teleopScore)
                    .bind("endgameScore", endgameScore)
                    .bind("totalScore", totalScore)
                    .bind("notes", notes)
                    .bind("rawData", rawDataJson)
                    .bind("isBroken", isBroken)
                    .bind("version", incomingVersion)
                    .bind("isDeleted", isDeleted)
                    .bind("authorPubKey", authorPubKey)
                    .bind("authorSig", authorSig)
                    .bind("hostSig", hostSig)
                    .execute();
            count++;
        }
        return count;
    }

    private static Set<String> collectTargetRowIds(
            Map<String, JsonObject> rows,
            Map<String, List<String>> dirtyRows,
            String tableId,
            boolean projectAll
    ) {
        if (projectAll) {
            return new LinkedHashSet<>(rows.keySet());
        }
        if (dirtyRows == null) {
            return Collections.emptySet();
        }
        List<String> ids = dirtyRows.get(tableId);
        if (ids == null || ids.isEmpty()) {
            return Collections.emptySet();
        }
        return new HashSet<>(ids);
    }

    private static int parseTeamPrefix(String compositeRowId) {
        if (compositeRowId == null) return 0;
        int sep = compositeRowId.indexOf("::");
        String prefix = sep >= 0 ? compositeRowId.substring(0, sep) : compositeRowId;
        return parseIntSafe(prefix, 0);
    }

    private static int parseIntSafe(String raw, int fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        try {
            return Integer.parseInt(raw.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static String normalizeTag(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.matches("^[A-Za-z0-9 _#-]+$")) {
            return trimmed.toLowerCase(Locale.ROOT);
        }
        return trimmed;
    }

    private static String getStr(JsonObject obj, String key, String fallback) {
        JsonElement el = obj.get(key);
        if (el == null || el.isJsonNull()) return fallback;
        if (el.isJsonPrimitive()) return el.getAsString();
        return fallback;
    }

    private static String getStrOrNull(JsonObject obj, String key) {
        JsonElement el = obj.get(key);
        if (el == null || el.isJsonNull()) return null;
        if (el.isJsonPrimitive()) return el.getAsString();
        return null;
    }

    private static int getInt(JsonObject obj, String key, int fallback) {
        JsonElement el = obj.get(key);
        if (el == null || el.isJsonNull() || !el.isJsonPrimitive()) return fallback;
        try {
            return (int) Math.round(el.getAsDouble());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static double getDouble(JsonObject obj, String key, double fallback) {
        JsonElement el = obj.get(key);
        if (el == null || el.isJsonNull() || !el.isJsonPrimitive()) return fallback;
        try {
            return el.getAsDouble();
        } catch (Exception e) {
            return fallback;
        }
    }

    private static Double getNullableDouble(JsonObject obj, String key) {
        JsonElement el = obj.get(key);
        if (el == null || el.isJsonNull() || !el.isJsonPrimitive()) return null;
        try {
            return el.getAsDouble();
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean getBool(JsonObject obj, String key, boolean fallback) {
        JsonElement el = obj.get(key);
        if (el == null || el.isJsonNull() || !el.isJsonPrimitive()) return fallback;
        try {
            if (el.getAsJsonPrimitive().isBoolean()) return el.getAsBoolean();
            if (el.getAsJsonPrimitive().isNumber()) return el.getAsInt() != 0;
            return Boolean.parseBoolean(el.getAsString());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static String nonBlankOr(String candidate, String fallback) {
        return (candidate != null && !candidate.isBlank()) ? candidate.trim() : fallback;
    }

    private static String truncate(String val, int maxLen) {
        if (val == null) return "";
        return val.length() <= maxLen ? val : val.substring(0, maxLen);
    }

    private static String truncateNullable(String val, int maxLen) {
        if (val == null) return null;
        return val.length() <= maxLen ? val : val.substring(0, maxLen);
    }
}
