package com.bear27570.app.db;

import com.bear27570.app.service.CrdtProjectionService;
import com.bear27570.app.util.DbUtil;
import org.jdbi.v3.core.Jdbi;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Startup self-healing migrator that deduplicates exact content-identical active
 * {@code scouting_records} duplicates (created when earlier Simulator re-runs left stale
 * {@code event_crdt_state} rows and generated new random UUIDs).
 *
 * <p>Why tombstone losers instead of hard {@code DELETE}: TinyBase CRDT merges are additive
 * for absent rows; hard-deleting duplicates in H2 would allow client IndexedDB caches to
 * resurrect them on next hydration. Marking losers {@code is_deleted = TRUE} with a bumped
 * {@code version}, cleared signature, and strictly newer server HLC inside
 * {@code event_crdt_state} converges every connected device cleanly.
 *
 * <p>Safety invariant: rows are grouped by {@code scout_id} plus every scoring/content field;
 * multi-scout conflicts or same-scout records with differing scores, notes, or rawData are
 * NEVER touched.
 */
public final class DuplicateRecordCleaner {

    private static final Logger logger = LoggerFactory.getLogger(DuplicateRecordCleaner.class);

    private record ContentKey(
            String eventId,
            String scoutId,
            int matchNumber,
            int teamNumber,
            int autoScore,
            int teleopScore,
            int endgameScore,
            int totalScore,
            String notes,
            String rawData,
            boolean isBroken
    ) {}

    private record RecordMeta(
            String id,
            String eventId,
            int version,
            boolean hasSignature,
            long createdAtMs
    ) {}

    private DuplicateRecordCleaner() {
    }

    public static int migrate(Jdbi jdbi) {
        synchronized (DbUtil.RECORD_WRITE_LOCK) {
            return jdbi.inTransaction(handle -> {
                Map<ContentKey, List<RecordMeta>> groups = new LinkedHashMap<>();
                handle.createQuery("""
                        SELECT id, event_id, scout_id, match_number, team_number,
                               auto_score, teleop_score, endgame_score, total_score,
                               COALESCE(notes, '') AS notes_norm,
                               COALESCE(raw_data, '') AS raw_data_norm,
                               is_broken, version, author_sig, created_at
                        FROM scouting_records
                        WHERE is_deleted = FALSE
                        """)
                        .map((rs, ctx) -> {
                            String id = rs.getString("id");
                            String eventId = rs.getString("event_id");
                            String scoutId = rs.getString("scout_id");
                            String notes = rs.getString("notes_norm");
                            String rawData = rs.getString("raw_data_norm");
                            String authorSig = rs.getString("author_sig");
                            Timestamp createdAt = rs.getTimestamp("created_at");
                            ContentKey key = new ContentKey(
                                    eventId != null ? eventId : "",
                                    scoutId != null ? scoutId : "",
                                    rs.getInt("match_number"),
                                    rs.getInt("team_number"),
                                    rs.getInt("auto_score"),
                                    rs.getInt("teleop_score"),
                                    rs.getInt("endgame_score"),
                                    rs.getInt("total_score"),
                                    notes != null ? notes : "",
                                    rawData != null ? rawData : "",
                                    rs.getBoolean("is_broken")
                            );
                            RecordMeta meta = new RecordMeta(
                                    id,
                                    eventId != null ? eventId : "",
                                    Math.max(1, rs.getInt("version")),
                                    authorSig != null && !authorSig.isBlank(),
                                    createdAt != null ? createdAt.getTime() : Long.MAX_VALUE
                            );
                            groups.computeIfAbsent(key, k -> new ArrayList<>()).add(meta);
                            return null;
                        })
                        .list();

                Comparator<RecordMeta> winnerOrder = Comparator
                        .comparingInt(RecordMeta::version).reversed()
                        .thenComparing(RecordMeta::hasSignature, Comparator.reverseOrder())
                        .thenComparingLong(RecordMeta::createdAtMs)
                        .thenComparing(RecordMeta::id);

                Map<String, Map<String, Integer>> losersByEvent = new LinkedHashMap<>();
                int totalCleaned = 0;

                for (List<RecordMeta> group : groups.values()) {
                    if (group.size() <= 1) {
                        continue;
                    }
                    group.sort(winnerOrder);
                    for (int i = 1; i < group.size(); i++) {
                        RecordMeta loser = group.get(i);
                        int nextVersion = loser.version() + 1;
                        handle.createUpdate("""
                                UPDATE scouting_records
                                SET is_deleted = TRUE,
                                    version = :nextVersion,
                                    author_pub_key = NULL,
                                    author_sig = NULL,
                                    updated_at = CURRENT_TIMESTAMP
                                WHERE id = :id
                                """)
                                .bind("nextVersion", nextVersion)
                                .bind("id", loser.id())
                                .execute();
                        losersByEvent
                                .computeIfAbsent(loser.eventId(), k -> new LinkedHashMap<>())
                                .put(loser.id(), nextVersion);
                        totalCleaned++;
                    }
                }

                for (Map.Entry<String, Map<String, Integer>> entry : losersByEvent.entrySet()) {
                    CrdtProjectionService.tombstoneScoutingRecordsInSnapshot(
                            handle, entry.getKey(), entry.getValue());
                }

                if (totalCleaned > 0) {
                    logger.info("Cleaned {} exact-duplicate scouting records across {} events",
                            totalCleaned, losersByEvent.size());
                }
                return totalCleaned;
            });
        }
    }
}
