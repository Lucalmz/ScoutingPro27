package com.bear27570.app.db;

import com.bear27570.app.dao.RecordDao;
import com.bear27570.app.model.ScoutingRecord;
import com.bear27570.app.service.CrdtProjectionService;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.flywaydb.core.Flyway;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class DuplicateRecordCleanerTest {

    private Jdbi jdbi;
    private final Gson gson = new Gson();

    @BeforeEach
    void setUp() {
        String url = "jdbc:h2:mem:dup_cleaner_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1";
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db").load().migrate();
        jdbi = JdbiConfig.create(url, "sa", "");
        jdbi.useHandle(h -> {
            h.execute("INSERT INTO users (id, username, password) VALUES ('host-1', 'Host', 'pw')");
            h.execute("INSERT INTO users (id, username, password) VALUES ('scout-a', 'Scouter A', 'pw')");
            h.execute("INSERT INTO users (id, username, password) VALUES ('scout-b', 'Scouter B', 'pw')");
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-1', 'Test Event', 'ABCDEFG', 'host-1')");
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-2', 'Other Event', 'HJKLMNP', 'host-1')");
        });
    }

    @AfterEach
    void tearDown() {
        JdbiConfig.closeDataSources();
    }

    private static JsonArray cell(JsonElement val, String hlc) {
        JsonArray arr = new JsonArray();
        arr.add(val);
        arr.add(hlc);
        return arr;
    }

    private static JsonArray scoutingRowStamp(String id, String eventId, String scoutId, int matchNum, int teamNum, int total, int version, boolean isDeleted, String sig) {
        JsonObject cells = new JsonObject();
        cells.add("id", cell(JsonParser.parseString("\"" + id + "\""), "0000001000000001"));
        cells.add("eventId", cell(JsonParser.parseString("\"" + eventId + "\""), "0000001000000001"));
        cells.add("scoutId", cell(JsonParser.parseString("\"" + scoutId + "\""), "0000001000000001"));
        cells.add("matchNumber", cell(JsonParser.parseString(String.valueOf(matchNum)), "0000001000000001"));
        cells.add("teamNumber", cell(JsonParser.parseString(String.valueOf(teamNum)), "0000001000000001"));
        cells.add("totalScore", cell(JsonParser.parseString(String.valueOf(total)), "0000001000000001"));
        cells.add("version", cell(JsonParser.parseString(String.valueOf(version)), "0000001000000001"));
        cells.add("isDeleted", cell(JsonParser.parseString(String.valueOf(isDeleted)), "0000001000000001"));
        cells.add("authorPubKey", cell(JsonParser.parseString("\"PUB_" + id + "\""), "0000001000000001"));
        cells.add("authorSig", cell(JsonParser.parseString("\"" + sig + "\""), "0000001000000001"));
        JsonArray row = new JsonArray();
        row.add(cells);
        row.add("0000001000000001");
        return row;
    }

    @Test
    void tombstonesExactDuplicatesInDbAndCrdtWhilePreservingRealConflicts() {
        jdbi.useHandle(h -> {
            // Exact duplicate pair from same scout -> keep 1 winner, tombstone 1 loser
            h.execute("""
                    INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                        auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status,
                        is_broken, is_deleted, version, author_pub_key, author_sig, created_at, updated_at)
                    VALUES ('dup-a', 'evt-1', 'scout-a', 'Scouter A', 1, 27570,
                        10, 40, 15, 65, 'ok', '{"matchNumber":1}', 'SYNCED', FALSE, FALSE, 1, 'PUB_dup-a', 'SIG_A',
                        TIMESTAMP '2026-12-04 00:32:00', TIMESTAMP '2026-12-04 00:32:00')
                    """);
            h.execute("""
                    INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                        auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status,
                        is_broken, is_deleted, version, author_pub_key, author_sig, created_at, updated_at)
                    VALUES ('dup-b', 'evt-1', 'scout-a', 'Scouter A', 1, 27570,
                        10, 40, 15, 65, 'ok', '{"matchNumber":1}', 'SYNCED', FALSE, FALSE, 1, 'PUB_dup-b', 'SIG_B',
                        TIMESTAMP '2026-12-06 21:00:00', TIMESTAMP '2026-12-06 21:00:00')
                    """);
            // Real multi-scout conflict -> MUST stay untouched
            h.execute("""
                    INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                        auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status,
                        is_broken, is_deleted, version, created_at, updated_at)
                    VALUES ('multi-a', 'evt-1', 'scout-a', 'Scouter A', 2, 16093,
                        10, 20, 5, 35, 'ok', '{}', 'SYNCED', FALSE, FALSE, 1,
                        TIMESTAMP '2026-12-04 00:32:00', TIMESTAMP '2026-12-04 00:32:00')
                    """);
            h.execute("""
                    INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                        auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status,
                        is_broken, is_deleted, version, created_at, updated_at)
                    VALUES ('multi-b', 'evt-1', 'scout-b', 'Scouter B', 2, 16093,
                        10, 20, 5, 35, 'ok', '{}', 'SYNCED', FALSE, FALSE, 1,
                        TIMESTAMP '2026-12-04 00:32:00', TIMESTAMP '2026-12-04 00:32:00')
                    """);
            // Same-scout differing score -> MUST stay untouched
            h.execute("""
                    INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                        auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status,
                        is_broken, is_deleted, version, created_at, updated_at)
                    VALUES ('diff-1', 'evt-1', 'scout-a', 'Scouter A', 3, 12527,
                        10, 20, 5, 35, 'ok', '{}', 'SYNCED', FALSE, FALSE, 1,
                        TIMESTAMP '2026-12-04 00:32:00', TIMESTAMP '2026-12-04 00:32:00')
                    """);
            h.execute("""
                    INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                        auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status,
                        is_broken, is_deleted, version, created_at, updated_at)
                    VALUES ('diff-2', 'evt-1', 'scout-a', 'Scouter A', 3, 12527,
                        10, 24, 5, 39, 'ok', '{}', 'SYNCED', FALSE, FALSE, 1,
                        TIMESTAMP '2026-12-04 00:35:00', TIMESTAMP '2026-12-04 00:35:00')
                    """);

            // Seed CRDT snapshot containing dup-a and dup-b
            JsonObject recRows = new JsonObject();
            recRows.add("dup-a", scoutingRowStamp("dup-a", "evt-1", "scout-a", 1, 27570, 65, 1, false, "SIG_A"));
            recRows.add("dup-b", scoutingRowStamp("dup-b", "evt-1", "scout-a", 1, 27570, 65, 1, false, "SIG_B"));
            JsonArray recTable = new JsonArray();
            recTable.add(recRows);
            recTable.add("");
            JsonObject tablesObj = new JsonObject();
            tablesObj.add("scouting_records", recTable);
            JsonArray tablesStamp = new JsonArray();
            tablesStamp.add(tablesObj);
            tablesStamp.add("");
            JsonArray root = new JsonArray();
            root.add(tablesStamp);
            JsonArray valuesStamp = new JsonArray();
            valuesStamp.add(new JsonObject());
            valuesStamp.add("");
            root.add(valuesStamp);

            h.createUpdate("INSERT INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json) VALUES ('evt-1', 1, 10, :json)")
                    .bind("json", gson.toJson(root))
                    .execute();
        });

        int cleaned = DuplicateRecordCleaner.migrate(jdbi);
        assertThat(cleaned).isEqualTo(1);

        // Idempotent rerun
        assertThat(DuplicateRecordCleaner.migrate(jdbi)).isZero();

        jdbi.useHandle(h -> {
            RecordDao dao = h.attach(RecordDao.class);
            ScoutingRecord winner = dao.findById("dup-a");
            ScoutingRecord loser = dao.findById("dup-b");
            assertThat(winner.isDeleted()).isFalse();
            assertThat(winner.getAuthorSig()).isEqualTo("SIG_A");
            assertThat(loser.isDeleted()).isTrue();
            assertThat(loser.getVersion()).isEqualTo(2);
            assertThat(loser.getAuthorPubKey()).isNull();
            assertThat(loser.getAuthorSig()).isNull();

            // Multi-scout and different-score rows remain active
            assertThat(dao.findById("multi-a").isDeleted()).isFalse();
            assertThat(dao.findById("multi-b").isDeleted()).isFalse();
            assertThat(dao.findById("diff-1").isDeleted()).isFalse();
            assertThat(dao.findById("diff-2").isDeleted()).isFalse();

            // Verify CRDT snapshot tombstoned loser with explicit empty signature strings and bumped revision
            Long rev = h.createQuery("SELECT snapshot_revision FROM event_crdt_state WHERE event_id = 'evt-1'")
                    .mapTo(Long.class).one();
            assertThat(rev).isEqualTo(11L);
            String json = h.createQuery("SELECT crdt_snapshot_json FROM event_crdt_state WHERE event_id = 'evt-1'")
                    .map((rs, ctx) -> rs.getString("crdt_snapshot_json")).one();
            Map<String, JsonObject> rows = CrdtProjectionService.extractTableRows(JsonParser.parseString(json), "scouting_records");
            assertThat(rows.get("dup-a").get("isDeleted").getAsBoolean()).isFalse();
            assertThat(rows.get("dup-b").get("isDeleted").getAsBoolean()).isTrue();
            assertThat(rows.get("dup-b").get("version").getAsInt()).isEqualTo(2);
            assertThat(rows.get("dup-b").get("authorPubKey").getAsString()).isEmpty();
            assertThat(rows.get("dup-b").get("authorSig").getAsString()).isEmpty();
        });
    }

    @Test
    void recordDaoClearsStaleSignatureWhenSignedFieldsChangeWithoutNewSig() {
        jdbi.useExtension(RecordDao.class, dao -> {
            ScoutingRecord initial = new ScoutingRecord();
            initial.setId("sig-test-1");
            initial.setEventId("evt-1");
            initial.setScoutId("scout-a");
            initial.setScoutName("Scouter A");
            initial.setMatchNumber(5);
            initial.setTeamNumber(27570);
            initial.setAutoScore(10);
            initial.setTeleopScore(20);
            initial.setEndgameScore(5);
            initial.setTotalScore(35);
            initial.setNotes("v1");
            initial.setRawData("{}");
            initial.setSyncStatus("SYNCED");
            initial.setIsBroken(false);
            initial.setIsDeleted(false);
            initial.setVersion(1);
            initial.setAuthorPubKey("PUB_V1");
            initial.setAuthorSig("SIG_V1");
            dao.upsert(initial);

            // Same canonical signed fields with blank incoming signature -> preserves target signature
            ScoutingRecord noop = new ScoutingRecord();
            noop.setId("sig-test-1");
            noop.setEventId("evt-1");
            noop.setScoutId("scout-a");
            noop.setScoutName("Renamed A");
            noop.setMatchNumber(5);
            noop.setTeamNumber(27570);
            noop.setAutoScore(10);
            noop.setTeleopScore(20);
            noop.setEndgameScore(5);
            noop.setTotalScore(35);
            noop.setNotes("v1");
            noop.setRawData("{}");
            noop.setSyncStatus("SYNCED");
            noop.setIsBroken(false);
            noop.setIsDeleted(false);
            noop.setVersion(2);
            noop.setAuthorPubKey("");
            noop.setAuthorSig("");
            dao.upsert(noop);
            ScoutingRecord afterNoop = dao.findById("sig-test-1");
            assertThat(afterNoop.getAuthorPubKey()).isEqualTo("PUB_V1");
            assertThat(afterNoop.getAuthorSig()).isEqualTo("SIG_V1");

            // Mutated score with blank incoming signature -> MUST clear stale signature to NULL
            ScoutingRecord mutated = new ScoutingRecord();
            mutated.setId("sig-test-1");
            mutated.setEventId("evt-1");
            mutated.setScoutId("scout-a");
            mutated.setScoutName("Renamed A");
            mutated.setMatchNumber(5);
            mutated.setTeamNumber(27570);
            mutated.setAutoScore(10);
            mutated.setTeleopScore(40);
            mutated.setEndgameScore(5);
            mutated.setTotalScore(55);
            mutated.setNotes("v3");
            mutated.setRawData("{}");
            mutated.setSyncStatus("SYNCED");
            mutated.setIsBroken(false);
            mutated.setIsDeleted(false);
            mutated.setVersion(3);
            mutated.setAuthorPubKey("");
            mutated.setAuthorSig("");
            dao.upsert(mutated);
            ScoutingRecord afterMutate = dao.findById("sig-test-1");
            assertThat(afterMutate.getAuthorPubKey()).isNull();
            assertThat(afterMutate.getAuthorSig()).isNull();
            assertThat(afterMutate.getTotalScore()).isEqualTo(55);
        });
    }

    @Test
    void syncUserMigrationWritesExplicitEmptySigCellsAndCustomFieldProjectorBlocksCrossEventHijack() throws Exception {
        jdbi.useHandle(h -> {
            JsonObject recRows = new JsonObject();
            recRows.add("mig-rec-1", scoutingRowStamp("mig-rec-1", "evt-1", "scout-a", 4, 27570, 50, 1, false, "OLD_SIG"));
            JsonArray recTable = new JsonArray();
            recTable.add(recRows);
            recTable.add("");
            JsonObject tablesObj = new JsonObject();
            tablesObj.add("scouting_records", recTable);
            JsonArray tablesStamp = new JsonArray();
            tablesStamp.add(tablesObj);
            tablesStamp.add("");
            JsonArray root = new JsonArray();
            root.add(tablesStamp);
            JsonArray valuesStamp = new JsonArray();
            valuesStamp.add(new JsonObject());
            valuesStamp.add("");
            root.add(valuesStamp);
            h.createUpdate("INSERT INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json) VALUES ('evt-1', 1, 1, :json)")
                    .bind("json", gson.toJson(root))
                    .execute();

            CrdtProjectionService.syncUserMigrationInCrdtSnapshots(h, "evt-1", "scout-a", "scout-b", "Scouter B");
            String migratedJson = h.createQuery("SELECT crdt_snapshot_json FROM event_crdt_state WHERE event_id = 'evt-1'")
                    .map((rs, ctx) -> rs.getString("crdt_snapshot_json")).one();
            JsonObject migratedCells = JsonParser.parseString(migratedJson)
                    .getAsJsonArray().get(0).getAsJsonArray().get(0).getAsJsonObject()
                    .getAsJsonArray("scouting_records").get(0).getAsJsonObject()
                    .getAsJsonArray("mig-rec-1").get(0).getAsJsonObject();
            assertThat(migratedCells.has("authorPubKey")).isTrue();
            assertThat(migratedCells.getAsJsonArray("authorPubKey").get(0).getAsString()).isEmpty();
            assertThat(migratedCells.has("authorSig")).isTrue();
            assertThat(migratedCells.getAsJsonArray("authorSig").get(0).getAsString()).isEmpty();

            // Custom field owned by evt-1 must NOT be hijacked by evt-2 CRDT projection
            h.execute("""
                    INSERT INTO event_custom_fields (id, event_id, target, phase, name, field_key, field_type, order_seq, is_active)
                    VALUES ('cf-owned-by-evt1', 'evt-1', 'MATCH', 'teleop', 'Original', 'orig_key', 'number', 1, TRUE)
                    """);
        });

        JsonObject cfCells = new JsonObject();
        cfCells.add("id", cell(JsonParser.parseString("\"cf-owned-by-evt1\""), "0000002000000001"));
        cfCells.add("eventId", cell(JsonParser.parseString("\"evt-2\""), "0000002000000001"));
        cfCells.add("target", cell(JsonParser.parseString("\"MATCH\""), "0000002000000001"));
        cfCells.add("name", cell(JsonParser.parseString("\"Hijacked\""), "0000002000000001"));
        cfCells.add("fieldKey", cell(JsonParser.parseString("\"orig_key\""), "0000002000000001"));
        cfCells.add("fieldType", cell(JsonParser.parseString("\"number\""), "0000002000000001"));
        JsonArray cfRow = new JsonArray();
        cfRow.add(cfCells);
        cfRow.add("0000002000000001");
        JsonObject cfRows = new JsonObject();
        cfRows.add("cf-owned-by-evt1", cfRow);
        JsonArray cfTable = new JsonArray();
        cfTable.add(cfRows);
        cfTable.add("");
        JsonObject tablesObj = new JsonObject();
        tablesObj.add("custom_fields", cfTable);
        JsonArray tablesStamp = new JsonArray();
        tablesStamp.add(tablesObj);
        tablesStamp.add("");
        JsonArray snap = new JsonArray();
        snap.add(tablesStamp);
        JsonArray vals = new JsonArray();
        vals.add(new JsonObject());
        vals.add("");
        snap.add(vals);

        CrdtProjectionService service = new CrdtProjectionService(jdbi, gson);
        service.saveAndProject("evt-2", "host-1", true, 1, 1L, snap, Map.of(), true);

        jdbi.useHandle(h -> {
            String owner = h.createQuery("SELECT event_id FROM event_custom_fields WHERE id = 'cf-owned-by-evt1'")
                    .mapTo(String.class).one();
            String name = h.createQuery("SELECT name FROM event_custom_fields WHERE id = 'cf-owned-by-evt1'")
                    .mapTo(String.class).one();
            assertThat(owner).isEqualTo("evt-1");
            assertThat(name).isEqualTo("Original");
        });
    }
}
