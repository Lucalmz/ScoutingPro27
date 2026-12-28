package com.bear27570.app.routes;

import com.bear27570.app.db.JdbiConfig;
import com.bear27570.app.model.ScoutingEvent;
import com.bear27570.app.model.ScoutingRecord;
import com.bear27570.app.service.CrdtProjectionService;
import com.bear27570.app.util.AESUtil;
import com.bear27570.app.util.EcdsaRecordVerifier;
import com.bear27570.app.util.JwtUtil;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.javalin.Javalin;
import io.javalin.testtools.HttpClient;
import io.javalin.testtools.JavalinTest;
import org.flywaydb.core.Flyway;
import org.jdbi.v3.core.Jdbi;
import org.jdbi.v3.sqlobject.SqlObjectPlugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class SyncAndDataStabilityFixesTest {

    private static final String HLC_ALPHABET =
            "-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";

    @TempDir
    Path tempDir;

    private Jdbi jdbi;
    private ApiRoutes apiRoutes;
    private Javalin app;
    private String prevDataDir;
    private final Gson gson = new Gson();

    @BeforeEach
    void setUp() throws Exception {
        prevDataDir = System.getProperty("scouting.data.dir");
        System.setProperty("scouting.data.dir", tempDir.toAbsolutePath().toString());
        JwtUtil.resetForTest();
        AESUtil.resetForTest();
        AESUtil.initMasterKey();

        String url = "jdbc:h2:mem:test_stability_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1";
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db").load().migrate();
        jdbi = Jdbi.create(url, "sa", "");
        jdbi.installPlugin(new SqlObjectPlugin());
        apiRoutes = new ApiRoutes(jdbi);
        app = Javalin.create(config -> apiRoutes.register(config.routes));
    }

    @AfterEach
    void tearDown() {
        try {
            if (apiRoutes != null) apiRoutes.shutdown();
            JdbiConfig.closeDataSources();
        } finally {
            JwtUtil.resetForTest();
            AESUtil.resetForTest();
            if (prevDataDir == null) System.clearProperty("scouting.data.dir");
            else System.setProperty("scouting.data.dir", prevDataDir);
        }
    }

    private static String encodeHlc(long logicalTimeMs, int counter, String client5) {
        StringBuilder sb = new StringBuilder(16);
        for (int shift = 36; shift >= 0; shift -= 6) {
            sb.append(HLC_ALPHABET.charAt((int) ((logicalTimeMs >>> shift) & 0x3FL)));
        }
        for (int shift = 18; shift >= 0; shift -= 6) {
            sb.append(HLC_ALPHABET.charAt((counter >>> shift) & 0x3F));
        }
        sb.append(client5);
        return sb.toString();
    }

    private static JsonArray stampedCell(Object val, String hlc) {
        JsonArray arr = new JsonArray();
        arr.add(new Gson().toJsonTree(val));
        arr.add(hlc);
        return arr;
    }

    private static JsonArray buildSnapshotWithCellHlcs(
            Map<String, Map<String, Map<String, JsonArray>>> tables
    ) {
        JsonObject tablesObj = new JsonObject();
        for (var tableEntry : tables.entrySet()) {
            JsonObject rowsObj = new JsonObject();
            for (var rowEntry : tableEntry.getValue().entrySet()) {
                JsonObject cellsObj = new JsonObject();
                for (var cellEntry : rowEntry.getValue().entrySet()) {
                    cellsObj.add(cellEntry.getKey(), cellEntry.getValue());
                }
                JsonArray rowStamp = new JsonArray();
                rowStamp.add(cellsObj);
                rowStamp.add("");
                rowsObj.add(rowEntry.getKey(), rowStamp);
            }
            JsonArray tableStamp = new JsonArray();
            tableStamp.add(rowsObj);
            tableStamp.add("");
            tablesObj.add(tableEntry.getKey(), tableStamp);
        }
        JsonArray tablesStamp = new JsonArray();
        tablesStamp.add(tablesObj);
        tablesStamp.add("");
        JsonArray valuesStamp = new JsonArray();
        valuesStamp.add(new JsonObject());
        valuesStamp.add("");
        JsonArray root = new JsonArray();
        root.add(tablesStamp);
        root.add(valuesStamp);
        return root;
    }

    private Map<?, ?> registerUser(HttpClient client, String username) {
        var res = client.post("/api/user/register", gson.toJson(Map.of("username", username, "password", "Pass123!")));
        assertThat(res.code()).isEqualTo(200);
        return gson.fromJson(res.body().string(), Map.class);
    }

    private Map<?, ?> createEvent(HttpClient client, String token, String name) {
        var res = client.post("/api/events", gson.toJson(Map.of("name", name)),
                r -> r.header("Authorization", "Bearer " + token));
        assertThat(res.code()).isEqualTo(200);
        return gson.fromJson(res.body().string(), Map.class);
    }

    @Test
    void concurrentSameRevisionPutsMergeCollaborativeCellsAndKeepSignedRowsAtomic() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair aliceKp = kpg.generateKeyPair();

        JavalinTest.test(app, (server, client) -> {
            var alice = registerUser(client, "hlc_alice");
            String aliceId = (String) alice.get("id");
            String aliceToken = (String) alice.get("token");
            var evt = createEvent(client, aliceToken, "HLC Merge Event");
            String eventId = (String) evt.get("id");
            String inviteCode = (String) evt.get("inviteCode");

            var bob = registerUser(client, "hlc_bob");
            String bobId = (String) bob.get("id");
            String bobToken = (String) bob.get("token");
            assertThat(client.post("/api/events/join", gson.toJson(Map.of("inviteCode", inviteCode)),
                    r -> r.header("Authorization", "Bearer " + bobToken)).code()).isEqualTo(200);

            long baseMs = System.currentTimeMillis() - 10_000L;
            String hlcT1 = encodeHlc(baseMs, 1, "dev01");
            String hlcT2 = encodeHlc(baseMs + 2000L, 1, "dev02");
            String hlcT3 = encodeHlc(baseMs + 3000L, 1, "dev03");

            // Sign Alice's scouting record at version 2
            ScoutingRecord recV2 = new ScoutingRecord();
            recV2.setId("rec-atomic-1");
            recV2.setEventId(eventId);
            recV2.setScoutId(aliceId);
            recV2.setMatchNumber(1);
            recV2.setTeamNumber(27570);
            recV2.setAutoScore(20);
            recV2.setTeleopScore(50);
            recV2.setEndgameScore(10);
            recV2.setTotalScore(80);
            recV2.setNotes("v2 genuine");
            recV2.setRawData("{}");
            recV2.setIsBroken(false);
            recV2.setIsDeleted(false);
            String alicePub = Base64.getEncoder().encodeToString(aliceKp.getPublic().getEncoded());
            Signature sig = Signature.getInstance("SHA256withECDSAinP1363Format");
            sig.initSign(aliceKp.getPrivate());
            sig.update(EcdsaRecordVerifier.buildCanonicalPayload(recV2).getBytes(StandardCharsets.UTF_8));
            String aliceSigB64 = Base64.getEncoder().encodeToString(sig.sign());

            // 1. Seed initial baseline rev=1
            Map<String, Map<String, Map<String, JsonArray>>> baseTables = new LinkedHashMap<>();
            baseTables.put("pit_records", Map.of("27570", Map.ofEntries(
                    Map.entry("id", stampedCell(eventId + "_pit_27570", hlcT1)),
                    Map.entry("eventId", stampedCell(eventId, hlcT1)),
                    Map.entry("teamNumber", stampedCell(27570, hlcT1)),
                    Map.entry("scoutId", stampedCell(aliceId, hlcT1)),
                    Map.entry("scoutName", stampedCell("Alice", hlcT1)),
                    Map.entry("weightLbs", stampedCell(28.0, hlcT1)),
                    Map.entry("launcherType", stampedCell("Flywheel", hlcT1)),
                    Map.entry("version", stampedCell(1, hlcT1)),
                    Map.entry("isDeleted", stampedCell(false, hlcT1))
            )));
            baseTables.put("pit_batteries", Map.of("bat-1", Map.of(
                    "id", stampedCell("bat-1", hlcT1),
                    "eventId", stampedCell(eventId, hlcT1),
                    "label", stampedCell("BAT-1", hlcT1)
            )));
            baseTables.put("scouting_records", Map.of("rec-atomic-1", Map.ofEntries(
                    Map.entry("id", stampedCell("rec-atomic-1", hlcT2)),
                    Map.entry("eventId", stampedCell(eventId, hlcT2)),
                    Map.entry("scoutId", stampedCell(aliceId, hlcT2)),
                    Map.entry("scoutName", stampedCell("Alice", hlcT2)),
                    Map.entry("matchNumber", stampedCell(1, hlcT2)),
                    Map.entry("teamNumber", stampedCell(27570, hlcT2)),
                    Map.entry("autoScore", stampedCell(20, hlcT2)),
                    Map.entry("teleopScore", stampedCell(50, hlcT2)),
                    Map.entry("endgameScore", stampedCell(10, hlcT2)),
                    Map.entry("totalScore", stampedCell(80, hlcT2)),
                    Map.entry("notes", stampedCell("v2 genuine", hlcT2)),
                    Map.entry("rawDataJson", stampedCell("{}", hlcT2)),
                    Map.entry("isBroken", stampedCell(false, hlcT2)),
                    Map.entry("version", stampedCell(2, hlcT2)),
                    Map.entry("isDeleted", stampedCell(false, hlcT2)),
                    Map.entry("authorPubKey", stampedCell(alicePub, hlcT2)),
                    Map.entry("authorSig", stampedCell(aliceSigB64, hlcT2))
            )));
            JsonObject put1 = new JsonObject();
            put1.addProperty("hostEpoch", 1);
            put1.addProperty("snapshotRevision", 1);
            put1.addProperty("fullProjection", true);
            put1.add("snapshot", buildSnapshotWithCellHlcs(baseTables));
            assertThat(client.put("/api/events/" + eventId + "/crdt-state", gson.toJson(put1),
                    r -> r.header("Authorization", "Bearer " + aliceToken)).code()).isEqualTo(200);

            // 2. Host updates weightLbs=32.5 (hlcT2) at rev=2
            Map<String, Map<String, Map<String, JsonArray>>> hostEdit = new LinkedHashMap<>();
            hostEdit.put("pit_records", Map.of("27570", Map.ofEntries(
                    Map.entry("id", stampedCell(eventId + "_pit_27570", hlcT1)),
                    Map.entry("eventId", stampedCell(eventId, hlcT1)),
                    Map.entry("teamNumber", stampedCell(27570, hlcT1)),
                    Map.entry("scoutId", stampedCell(aliceId, hlcT1)),
                    Map.entry("scoutName", stampedCell("Alice", hlcT1)),
                    Map.entry("weightLbs", stampedCell(32.5, hlcT2)),
                    Map.entry("launcherType", stampedCell("Flywheel", hlcT1)),
                    Map.entry("version", stampedCell(1, hlcT1)),
                    Map.entry("isDeleted", stampedCell(false, hlcT1))
            )));
            JsonObject put2 = new JsonObject();
            put2.addProperty("hostEpoch", 1);
            put2.addProperty("snapshotRevision", 2);
            put2.add("snapshot", buildSnapshotWithCellHlcs(hostEdit));
            put2.add("dirtyRows", JsonParser.parseString(gson.toJson(Map.of("pit_records", List.of("27570")))));
            assertThat(client.put("/api/events/" + eventId + "/crdt-state", gson.toJson(put2),
                    r -> r.header("Authorization", "Bearer " + aliceToken)).code()).isEqualTo(200);

            // 3. Bob concurrently submits SAME rev=2 from stale base (weightLbs=28.0 at hlcT1),
            //    adding launcherType=Turret (hlcT3) + bat-2 + omitting bat-1 and scouting_records!
            Map<String, Map<String, Map<String, JsonArray>>> bobEdit = new LinkedHashMap<>();
            bobEdit.put("pit_records", Map.of("27570", Map.ofEntries(
                    Map.entry("id", stampedCell(eventId + "_pit_27570", hlcT1)),
                    Map.entry("eventId", stampedCell(eventId, hlcT1)),
                    Map.entry("teamNumber", stampedCell(27570, hlcT1)),
                    Map.entry("scoutId", stampedCell(bobId, hlcT1)),
                    Map.entry("scoutName", stampedCell("Bob", hlcT1)),
                    Map.entry("weightLbs", stampedCell(28.0, hlcT1)),
                    Map.entry("launcherType", stampedCell("Turret", hlcT3)),
                    Map.entry("version", stampedCell(1, hlcT1)),
                    Map.entry("isDeleted", stampedCell(false, hlcT1))
            )));
            bobEdit.put("pit_batteries", Map.of("bat-2", Map.of(
                    "id", stampedCell("bat-2", hlcT3),
                    "eventId", stampedCell(eventId, hlcT3),
                    "label", stampedCell("BAT-2", hlcT3)
            )));
            JsonObject putBob = new JsonObject();
            putBob.addProperty("hostEpoch", 1);
            putBob.addProperty("snapshotRevision", 2);
            putBob.add("snapshot", buildSnapshotWithCellHlcs(bobEdit));
            putBob.add("dirtyRows", JsonParser.parseString(gson.toJson(Map.of("pit_records", List.of("27570")))));
            var bobRes = client.put("/api/events/" + eventId + "/crdt-state", gson.toJson(putBob),
                    r -> r.header("Authorization", "Bearer " + bobToken));
            assertThat(bobRes.code()).isEqualTo(200);
            JsonObject bobJson = JsonParser.parseString(bobRes.body().string()).getAsJsonObject();
            assertThat(bobJson.get("merged").getAsBoolean()).isTrue();
            assertThat(bobJson.get("snapshotRevision").getAsLong()).isEqualTo(3L);

            // Verify BOTH edits merged (no lost weightLbs, no lost launcherType, no lost bat-1/bat-2, intact signed rec-atomic-1)
            var getRes = client.get("/api/events/" + eventId + "/crdt-state",
                    r -> r.header("Authorization", "Bearer " + aliceToken));
            JsonElement mergedSnap = JsonParser.parseString(getRes.body().string()).getAsJsonObject().get("snapshot");
            Map<String, JsonObject> pits = CrdtProjectionService.extractTableRows(mergedSnap, "pit_records");
            assertThat(pits.get("27570").get("weightLbs").getAsDouble()).isEqualTo(32.5);
            assertThat(pits.get("27570").get("launcherType").getAsString()).isEqualTo("Turret");

            Map<String, JsonObject> bats = CrdtProjectionService.extractTableRows(mergedSnap, "pit_batteries");
            assertThat(bats).containsKeys("bat-1", "bat-2");

            Map<String, JsonObject> recs = CrdtProjectionService.extractTableRows(mergedSnap, "scouting_records");
            assertThat(recs.get("rec-atomic-1").get("notes").getAsString()).isEqualTo("v2 genuine");
            assertThat(recs.get("rec-atomic-1").get("authorSig").getAsString()).isEqualTo(aliceSigB64);

            // Relational H2 projection ALSO received the merged Pit row at same version=1
            jdbi.useHandle(h -> {
                var row = h.createQuery("SELECT weight_lbs, launcher_type FROM pit_scouting_records WHERE event_id = ? AND team_number = 27570")
                        .bind(0, eventId).mapToMap().one();
                assertThat(((Number) row.get("weight_lbs")).doubleValue()).isEqualTo(32.5);
                assertThat(row.get("launcher_type")).isEqualTo("Turret");
            });

            // 4. Lower-version CRDT projection MUST NOT downgrade higher-version relational rows
            jdbi.useHandle(h -> {
                h.execute("UPDATE scouting_records SET notes = 'db v5', total_score = 199, version = 5 WHERE id = 'rec-atomic-1'");
                h.execute("UPDATE pit_scouting_records SET weight_lbs = 41.0, version = 5 WHERE event_id = ? AND team_number = 27570", eventId);
            });
            JsonObject downgradeReq = new JsonObject();
            downgradeReq.addProperty("hostEpoch", 1);
            downgradeReq.addProperty("snapshotRevision", 4);
            downgradeReq.addProperty("fullProjection", true);
            downgradeReq.add("snapshot", buildSnapshotWithCellHlcs(baseTables));
            assertThat(client.put("/api/events/" + eventId + "/crdt-state", gson.toJson(downgradeReq),
                    r -> r.header("Authorization", "Bearer " + aliceToken)).code()).isEqualTo(200);

            jdbi.useHandle(h -> {
                var recRow = h.createQuery("SELECT notes, total_score, version FROM scouting_records WHERE id = 'rec-atomic-1'").mapToMap().one();
                assertThat(recRow.get("notes")).isEqualTo("db v5");
                assertThat(((Number) recRow.get("total_score")).intValue()).isEqualTo(199);
                assertThat(((Number) recRow.get("version")).intValue()).isEqualTo(5);

                var pitRow = h.createQuery("SELECT weight_lbs, version FROM pit_scouting_records WHERE event_id = ? AND team_number = 27570")
                        .bind(0, eventId).mapToMap().one();
                assertThat(((Number) pitRow.get("weight_lbs")).doubleValue()).isEqualTo(41.0);
                assertThat(((Number) pitRow.get("version")).intValue()).isEqualTo(5);
            });
        });
    }

    @Test
    void renameMergeAndMigrateScoutSynchronizeCrdtSnapshotsAndClearStaleSignatures() {
        JavalinTest.test(app, (server, client) -> {
            var alice = registerUser(client, "sync_alice");
            String aliceId = (String) alice.get("id");
            String aliceToken = (String) alice.get("token");
            var evt = createEvent(client, aliceToken, "Identity CRDT Sync Event");
            String eventId = (String) evt.get("id");

            var alt = registerUser(client, "sync_alice_alt");
            String altId = (String) alt.get("id");
            String altToken = (String) alt.get("token");

            String hlc = encodeHlc(System.currentTimeMillis() - 5000L, 1, "id001");
            jdbi.useHandle(h -> {
                h.execute("INSERT INTO event_users (event_id, user_id) VALUES (?, ?)", eventId, altId);
                h.execute("INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number, version, author_pub_key, author_sig) " +
                        "VALUES ('r_alice', ?, ?, 'sync_alice', 1, 27570, 1, 'oldPubA', 'oldSigA')", eventId, aliceId);
                h.execute("INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number, version, author_pub_key, author_sig) " +
                        "VALUES ('r_alt', ?, ?, 'sync_alice_alt', 2, 27570, 1, 'oldPubB', 'oldSigB')", eventId, altId);
                h.execute("INSERT INTO pit_scouting_records (id, event_id, team_number, scout_id, scout_name, version) " +
                        "VALUES ('p_alice', ?, 27570, ?, 'sync_alice', 1)", eventId, aliceId);
            });

            Map<String, Map<String, Map<String, JsonArray>>> tables = new LinkedHashMap<>();
            tables.put("scouting_records", Map.of(
                    "r_alice", Map.ofEntries(
                            Map.entry("id", stampedCell("r_alice", hlc)),
                            Map.entry("eventId", stampedCell(eventId, hlc)),
                            Map.entry("scoutId", stampedCell(aliceId, hlc)),
                            Map.entry("scoutName", stampedCell("sync_alice", hlc)),
                            Map.entry("matchNumber", stampedCell(1, hlc)),
                            Map.entry("teamNumber", stampedCell(27570, hlc)),
                            Map.entry("version", stampedCell(1, hlc)),
                            Map.entry("authorPubKey", stampedCell("oldPubA", hlc)),
                            Map.entry("authorSig", stampedCell("oldSigA", hlc))
                    ),
                    "r_alt", Map.ofEntries(
                            Map.entry("id", stampedCell("r_alt", hlc)),
                            Map.entry("eventId", stampedCell(eventId, hlc)),
                            Map.entry("scoutId", stampedCell(altId, hlc)),
                            Map.entry("scoutName", stampedCell("sync_alice_alt", hlc)),
                            Map.entry("matchNumber", stampedCell(2, hlc)),
                            Map.entry("teamNumber", stampedCell(27570, hlc)),
                            Map.entry("version", stampedCell(1, hlc)),
                            Map.entry("authorPubKey", stampedCell("oldPubB", hlc)),
                            Map.entry("authorSig", stampedCell("oldSigB", hlc))
                    )
            ));
            tables.put("pit_records", Map.of("27570", Map.of(
                    "id", stampedCell("p_alice", hlc),
                    "eventId", stampedCell(eventId, hlc),
                    "teamNumber", stampedCell(27570, hlc),
                    "scoutId", stampedCell(aliceId, hlc),
                    "scoutName", stampedCell("sync_alice", hlc),
                    "version", stampedCell(1, hlc)
            )));

            JsonObject seed = new JsonObject();
            seed.addProperty("hostEpoch", 1);
            seed.addProperty("snapshotRevision", 1);
            seed.add("snapshot", buildSnapshotWithCellHlcs(tables));
            assertThat(client.put("/api/events/" + eventId + "/crdt-state", gson.toJson(seed),
                    r -> r.header("Authorization", "Bearer " + aliceToken)).code()).isEqualTo(200);

            // 1. Rename keeps userId immutable -> CRDT scoutName updated & signature preserved
            var renameRes = client.post("/api/user/rename", gson.toJson(Map.of("newUsername", "alice_renamed")),
                    r -> r.header("Authorization", "Bearer " + aliceToken));
            assertThat(renameRes.code()).isEqualTo(200);
            String renamedToken = (String) gson.fromJson(renameRes.body().string(), Map.class).get("token");

            var afterRename = JsonParser.parseString(client.get("/api/events/" + eventId + "/crdt-state",
                    r -> r.header("Authorization", "Bearer " + renamedToken)).body().string()).getAsJsonObject();
            Map<String, JsonObject> renamedRecs = CrdtProjectionService.extractTableRows(afterRename.get("snapshot"), "scouting_records");
            assertThat(renamedRecs.get("r_alice").get("scoutName").getAsString()).isEqualTo("alice_renamed");
            assertThat(renamedRecs.get("r_alice").get("version").getAsInt()).isEqualTo(2);
            assertThat(renamedRecs.get("r_alice").get("authorSig").getAsString()).isEqualTo("oldSigA");

            // 2. Merge alt into alice_renamed -> relational & CRDT scoutId migrated and stale authorSig cleared
            var mergeRes = client.post("/api/user/merge",
                    gson.toJson(Map.of("targetUsername", "alice_renamed", "targetPassword", "Pass123!")),
                    r -> r.header("Authorization", "Bearer " + altToken));
            assertThat(mergeRes.code()).isEqualTo(200);
            // Real global account merge (/api/user/merge) deletes source user so altToken is invalidated (401)
            assertThat(client.get("/api/events/" + eventId + "/crdt-state",
                    r -> r.header("Authorization", "Bearer " + altToken)).code()).isEqualTo(401);

            var afterMerge = JsonParser.parseString(client.get("/api/events/" + eventId + "/crdt-state",
                    r -> r.header("Authorization", "Bearer " + renamedToken)).body().string()).getAsJsonObject();
            Map<String, JsonObject> mergedRecs = CrdtProjectionService.extractTableRows(afterMerge.get("snapshot"), "scouting_records");
            assertThat(mergedRecs.get("r_alt").get("scoutId").getAsString()).isEqualTo(aliceId);
            assertThat(mergedRecs.get("r_alt").get("scoutName").getAsString()).isEqualTo("alice_renamed");
            // Why: TinyBase applyMergeableChanges ignores omitted keys, so cleared signatures must be stamped as explicit "".
            assertThat(mergedRecs.get("r_alt").get("authorSig").getAsString()).isEmpty();
            assertThat(mergedRecs.get("r_alt").get("authorPubKey").getAsString()).isEmpty();

            jdbi.useHandle(h -> {
                var row = h.createQuery("SELECT scout_id, author_sig FROM scouting_records WHERE id = 'r_alt'").mapToMap().one();
                assertThat(row.get("scout_id")).isEqualTo(aliceId);
                assertThat(row.get("author_sig")).isNull();
            });

            // 3. Migrate-scout is strictly event-scoped: updates event CRDT snapshot & clears stale signature
            //    when scoutId changes, WITHOUT globally deleting registered user alice (401 belongs to /api/user/merge).
            var migrateRes = client.post("/api/records/migrate-scout", gson.toJson(Map.of(
                    "eventId", eventId,
                    "oldScoutId", aliceId,
                    "newScoutId", "new-scout-target",
                    "newScoutName", "TargetScout"
            )), r -> r.header("Authorization", "Bearer " + renamedToken));
            assertThat(migrateRes.code()).isEqualTo(200);
            int aliceUserCount = jdbi.withHandle(h -> h.createQuery("SELECT COUNT(*) FROM users WHERE id = ?")
                    .bind(0, aliceId).mapTo(Integer.class).one());
            assertThat(aliceUserCount).isEqualTo(1);

            String migratedSnapJson = jdbi.withHandle(h -> h.createQuery(
                    "SELECT crdt_snapshot_json FROM event_crdt_state WHERE event_id = ?")
                    .bind(0, eventId)
                    .map((rs, ctx) -> rs.getString("crdt_snapshot_json"))
                    .one());
            Map<String, JsonObject> migRecs = CrdtProjectionService.extractTableRows(
                    JsonParser.parseString(migratedSnapJson), "scouting_records");
            assertThat(migRecs.get("r_alice").get("scoutId").getAsString()).isEqualTo("new-scout-target");
            assertThat(migRecs.get("r_alice").get("authorSig").getAsString()).isEmpty();
            assertThat(migRecs.get("r_alice").get("authorPubKey").getAsString()).isEmpty();
        });
    }

    @Test
    void reparentEventDataMergesCrdtRewritesEventIdsKeepsHigherPitVersionAndValidatesPaths() {
        JavalinTest.test(app, (server, client) -> {
            var host = registerUser(client, "reparent_hlc_host");
            String hostId = (String) host.get("id");
            String hostToken = (String) host.get("token");

            // Invalid inviteCode / eventId path traversal MUST return 400
            assertThat(client.post("/api/events/join", gson.toJson(Map.of("inviteCode", "../evil")),
                    r -> r.header("Authorization", "Bearer " + hostToken)).code()).isEqualTo(400);
            assertThat(client.post("/api/events/external-sync", gson.toJson(Map.of(
                    "id", "../evil", "name", "Bad", "inviteCode", "SAFE12", "hostId", hostId
            )), r -> r.header("Authorization", "Bearer " + hostToken)).code()).isEqualTo(400);

            String inviteCode = "MRG777";
            String stubId = "ext_" + inviteCode;
            String authId = "evt_auth_mrg_777";
            String hlcOld = encodeHlc(System.currentTimeMillis() - 8000L, 1, "old01");
            String hlcNew = encodeHlc(System.currentTimeMillis() - 2000L, 1, "new01");

            Map<String, Map<String, Map<String, JsonArray>>> stubTables = new LinkedHashMap<>();
            stubTables.put("pit_batteries", Map.of("bat-offline", Map.of(
                    "id", stampedCell("bat-offline", hlcNew),
                    "eventId", stampedCell(stubId, hlcNew),
                    "label", stampedCell("OFFLINE-BAT", hlcNew)
            )));
            stubTables.put("pit_records", Map.of("27570", Map.of(
                    "id", stampedCell("pit-stub-27570", hlcNew),
                    "eventId", stampedCell(stubId, hlcNew),
                    "teamNumber", stampedCell(27570, hlcNew),
                    "weightLbs", stampedCell(34.5, hlcNew),
                    "version", stampedCell(3, hlcNew)
            )));

            Map<String, Map<String, Map<String, JsonArray>>> authTables = new LinkedHashMap<>();
            authTables.put("pit_batteries", Map.of("bat-auth", Map.of(
                    "id", stampedCell("bat-auth", hlcOld),
                    "eventId", stampedCell(authId, hlcOld),
                    "label", stampedCell("AUTH-BAT", hlcOld)
            )));
            authTables.put("pit_records", Map.of("27570", Map.of(
                    "id", stampedCell("pit-auth-27570", hlcOld),
                    "eventId", stampedCell(authId, hlcOld),
                    "teamNumber", stampedCell(27570, hlcOld),
                    "weightLbs", stampedCell(27.0, hlcOld),
                    "version", stampedCell(1, hlcOld)
            )));

            jdbi.useHandle(h -> {
                h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES (?, 'Stub', ?, ?)", stubId, inviteCode, hostId);
                h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES (?, 'Auth', 'AUTH01', ?)", authId, hostId);
                h.execute("INSERT INTO event_users (event_id, user_id) VALUES (?, ?)", authId, hostId);
                h.execute("INSERT INTO pit_scouting_records (id, event_id, team_number, scout_id, scout_name, weight_lbs, version) VALUES ('pit-stub-27570', ?, 27570, ?, 'Host', 34.5, 3)", stubId, hostId);
                h.execute("INSERT INTO pit_scouting_records (id, event_id, team_number, scout_id, scout_name, weight_lbs, version) VALUES ('pit-auth-27570', ?, 27570, ?, 'Host', 27.0, 1)", authId, hostId);
                h.execute("INSERT INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json) VALUES (?, 1, 2, ?)",
                        stubId, gson.toJson(buildSnapshotWithCellHlcs(stubTables)));
                h.execute("INSERT INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json) VALUES (?, 1, 4, ?)",
                        authId, gson.toJson(buildSnapshotWithCellHlcs(authTables)));
            });

            ScoutingEvent incoming = new ScoutingEvent();
            incoming.setId(authId);
            incoming.setName("Auth Synced");
            incoming.setInviteCode(inviteCode);
            incoming.setHostId(hostId);
            // Clear AUTH01 collision by deleting stub inviteCode check via updating auth event's code to inviteCode directly
            jdbi.useHandle(h -> {
                h.execute("UPDATE events SET invite_code = 'TEMP1' WHERE id = ?", stubId);
                h.execute("UPDATE events SET invite_code = ? WHERE id = ?", inviteCode, authId);
                h.execute("UPDATE events SET invite_code = ? WHERE id = ?", inviteCode + "X", authId);
                h.execute("UPDATE events SET invite_code = ? WHERE id = ?", inviteCode, stubId);
                h.execute("UPDATE events SET invite_code = NULL WHERE id = ?", authId);
            });

            var syncRes = client.post("/api/events/external-sync", gson.toJson(incoming),
                    r -> r.header("Authorization", "Bearer " + hostToken));
            assertThat(syncRes.code()).isEqualTo(200);

            jdbi.useHandle(h -> {
                // Higher version Pit row (34.5, v3) MUST win over older target (27.0, v1)
                var pit = h.createQuery("SELECT weight_lbs, version FROM pit_scouting_records WHERE event_id = ? AND team_number = 27570")
                        .bind(0, authId).mapToMap().one();
                assertThat(((Number) pit.get("weight_lbs")).doubleValue()).isEqualTo(34.5);
                assertThat(((Number) pit.get("version")).intValue()).isEqualTo(3);

                String mergedJson = h.createQuery("SELECT crdt_snapshot_json FROM event_crdt_state WHERE event_id = ?")
                        .bind(0, authId).mapTo(String.class).one();
                JsonElement mergedSnap = JsonParser.parseString(mergedJson);
                Map<String, JsonObject> bats = CrdtProjectionService.extractTableRows(mergedSnap, "pit_batteries");
                assertThat(bats).containsKeys("bat-offline", "bat-auth");
                assertThat(bats.get("bat-offline").get("eventId").getAsString()).isEqualTo(authId);

                Map<String, JsonObject> pits = CrdtProjectionService.extractTableRows(mergedSnap, "pit_records");
                assertThat(pits.get("27570").get("eventId").getAsString()).isEqualTo(authId);
                assertThat(pits.get("27570").get("weightLbs").getAsDouble()).isEqualTo(34.5);
            });
        });
    }

    @Test
    void compositeKeyProjectionSurvivesCrossEventAndSameEventPrimaryKeyCollisions() {
        JavalinTest.test(app, (server, client) -> {
            var host = registerUser(client, "pk_collide_host");
            String hostId = (String) host.get("id");
            String hostToken = (String) host.get("token");
            String evtA = (String) createEvent(client, hostToken, "Event A").get("id");
            String evtB = (String) createEvent(client, hostToken, "Event B").get("id");

            // Pre-seed Event A rows with IDs that Event B will collide with
            jdbi.useHandle(h -> {
                h.execute("INSERT INTO pit_scouting_records (id, event_id, team_number, scout_id, scout_name, weight_lbs, version) VALUES ('shared-pit-id', ?, 27570, ?, 'Host', 25.0, 1)", evtA, hostId);
                h.execute("INSERT INTO team_tags (id, event_id, team_number, tag, color, is_preset, created_by) VALUES ('shared-tag-id', ?, 27570, 'alpha', 'blue', FALSE, ?)", evtA, hostId);
                h.execute("INSERT INTO match_schedules (id, event_id, match_number, tournament_level, series, red1, red2, blue1, blue2) VALUES ('shared-sched-id', ?, 1, 'QUALIFICATION', 0, 1, 2, 3, 4)", evtA);
                h.execute("INSERT INTO scout_assignments (id, event_id, match_number, tournament_level, series, station, team_number) VALUES ('shared-assign-id', ?, 1, 'QUALIFICATION', 0, 'red1', 1)", evtA);
            });

            String hlc = encodeHlc(System.currentTimeMillis(), 1, "pk001");
            Map<String, Map<String, Map<String, JsonArray>>> evtBTables = new LinkedHashMap<>();
            evtBTables.put("pit_records", Map.of("27570", Map.of(
                    "id", stampedCell("shared-pit-id", hlc),
                    "eventId", stampedCell(evtB, hlc),
                    "teamNumber", stampedCell(27570, hlc),
                    "scoutId", stampedCell(hostId, hlc),
                    "scoutName", stampedCell("Host", hlc),
                    "weightLbs", stampedCell(31.0, hlc),
                    "version", stampedCell(1, hlc)
            )));
            evtBTables.put("team_tags", Map.of("27570::beta", Map.of(
                    "id", stampedCell("shared-tag-id", hlc),
                    "eventId", stampedCell(evtB, hlc),
                    "teamNumber", stampedCell(27570, hlc),
                    "tag", stampedCell("beta", hlc),
                    "active", stampedCell(true, hlc)
            )));
            evtBTables.put("schedules", Map.of(
                    "QUALIFICATION_1", Map.of(
                            "id", stampedCell("shared-sched-id", hlc),
                            "eventId", stampedCell(evtB, hlc),
                            "matchNumber", stampedCell(1, hlc),
                            "tournamentLevel", stampedCell("QUALIFICATION", hlc),
                            "red1", stampedCell(27570, hlc), "red2", stampedCell(11, hlc),
                            "blue1", stampedCell(22, hlc), "blue2", stampedCell(33, hlc)
                    ),
                    "QUALIFICATION_2", Map.of(
                            "eventId", stampedCell(evtB, hlc),
                            "matchNumber", stampedCell(2, hlc),
                            "tournamentLevel", stampedCell("QUALIFICATION", hlc),
                            "red1", stampedCell(27570, hlc), "red2", stampedCell(44, hlc),
                            "blue1", stampedCell(55, hlc), "blue2", stampedCell(66, hlc)
                    )
            ));
            evtBTables.put("assignments", Map.of("QUALIFICATION_1_red1", Map.of(
                    "id", stampedCell("shared-assign-id", hlc),
                    "eventId", stampedCell(evtB, hlc),
                    "matchNumber", stampedCell(1, hlc),
                    "tournamentLevel", stampedCell("QUALIFICATION", hlc),
                    "station", stampedCell("red1", hlc),
                    "teamNumber", stampedCell(27570, hlc)
            )));

            JsonObject reqB = new JsonObject();
            reqB.addProperty("hostEpoch", 1);
            reqB.addProperty("snapshotRevision", 1);
            reqB.addProperty("fullProjection", true);
            reqB.add("snapshot", buildSnapshotWithCellHlcs(evtBTables));
            var resB = client.put("/api/events/" + evtB + "/crdt-state", gson.toJson(reqB),
                    r -> r.header("Authorization", "Bearer " + hostToken));
            assertThat(resB.code()).isEqualTo(200);

            jdbi.useHandle(h -> {
                // Event A untouched
                assertThat(h.createQuery("SELECT weight_lbs FROM pit_scouting_records WHERE id = 'shared-pit-id'").mapTo(Double.class).one()).isEqualTo(25.0);
                // Event B rows saved cleanly with safe non-colliding PKs
                assertThat(h.createQuery("SELECT weight_lbs FROM pit_scouting_records WHERE event_id = ? AND team_number = 27570").bind(0, evtB).mapTo(Double.class).one()).isEqualTo(31.0);
                assertThat(h.createQuery("SELECT tag FROM team_tags WHERE event_id = ?").bind(0, evtB).mapTo(String.class).one()).isEqualTo("beta");
                assertThat(h.createQuery("SELECT red1 FROM match_schedules WHERE event_id = ? AND match_number = 1").bind(0, evtB).mapTo(Integer.class).one()).isEqualTo(27570);
                // Default schedule ID aligned with ScheduleRoutes (no "_M")
                String m2Id = h.createQuery("SELECT id FROM match_schedules WHERE event_id = ? AND match_number = 2").bind(0, evtB).mapTo(String.class).one();
                assertThat(m2Id).isEqualTo(evtB + "_QUALIFICATION_2");
                assertThat(h.createQuery("SELECT team_number FROM scout_assignments WHERE event_id = ? AND match_number = 1").bind(0, evtB).mapTo(Integer.class).one()).isEqualTo(27570);
            });
        });
    }

    @Test
    void reparentCrdtStateDoesNotOverwriteAuthoritativeSignedRecordWithUnsignedStubCopy() {
        String stubId = "ext_SIGTEST";
        String authId = "evt_auth_sigtest";
        long now = System.currentTimeMillis();
        String hlcStubOld = encodeHlc(now - 7_200_000L, 1, "stb01");
        String hlcAuthNewer = encodeHlc(now - 3_600_000L, 1, "aut01");

        Map<String, Map<String, Map<String, JsonArray>>> authTables = new LinkedHashMap<>();
        authTables.put("scouting_records", Map.of(
                "rec-shared", Map.ofEntries(
                        Map.entry("id", stampedCell("rec-shared", hlcAuthNewer)),
                        Map.entry("eventId", stampedCell(authId, hlcAuthNewer)),
                        Map.entry("scoutId", stampedCell("scoutA", hlcAuthNewer)),
                        Map.entry("matchNumber", stampedCell(1, hlcAuthNewer)),
                        Map.entry("teamNumber", stampedCell(27570, hlcAuthNewer)),
                        Map.entry("autoScore", stampedCell(42, hlcAuthNewer)),
                        Map.entry("version", stampedCell(1, hlcAuthNewer)),
                        Map.entry("authorPubKey", stampedCell("pubKeyA", hlcAuthNewer)),
                        Map.entry("authorSig", stampedCell("sigA", hlcAuthNewer))
                )
        ));

        Map<String, Map<String, Map<String, JsonArray>>> stubTables = new LinkedHashMap<>();
        stubTables.put("scouting_records", Map.of(
                "rec-shared", Map.ofEntries(
                        Map.entry("id", stampedCell("rec-shared", hlcStubOld)),
                        Map.entry("eventId", stampedCell(stubId, hlcStubOld)),
                        Map.entry("scoutId", stampedCell("scoutA", hlcStubOld)),
                        Map.entry("matchNumber", stampedCell(1, hlcStubOld)),
                        Map.entry("teamNumber", stampedCell(27570, hlcStubOld)),
                        Map.entry("autoScore", stampedCell(10, hlcStubOld)),
                        Map.entry("version", stampedCell(1, hlcStubOld)),
                        Map.entry("authorPubKey", stampedCell("pubOld", hlcStubOld)),
                        Map.entry("authorSig", stampedCell("sigOld", hlcStubOld))
                ),
                "rec-stub-only", Map.ofEntries(
                        Map.entry("id", stampedCell("rec-stub-only", hlcStubOld)),
                        Map.entry("eventId", stampedCell(stubId, hlcStubOld)),
                        Map.entry("scoutId", stampedCell("scoutB", hlcStubOld)),
                        Map.entry("matchNumber", stampedCell(2, hlcStubOld)),
                        Map.entry("teamNumber", stampedCell(118, hlcStubOld)),
                        Map.entry("autoScore", stampedCell(15, hlcStubOld)),
                        Map.entry("version", stampedCell(1, hlcStubOld))
                )
        ));

        jdbi.useTransaction(h -> {
            h.execute("INSERT INTO users (id, username, password) VALUES ('host_sig', 'HostSig', '')");
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES (?, 'Stub', 'SIGTST', 'host_sig')", stubId);
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES (?, 'Auth', 'AUTHSG', 'host_sig')", authId);
            h.execute("INSERT INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json) VALUES (?, 1, 1, ?)",
                    stubId, gson.toJson(buildSnapshotWithCellHlcs(stubTables)));
            h.execute("INSERT INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json) VALUES (?, 1, 2, ?)",
                    authId, gson.toJson(buildSnapshotWithCellHlcs(authTables)));

            CrdtProjectionService.reparentCrdtState(h, stubId, authId);

            String mergedJson = h.createQuery("SELECT crdt_snapshot_json FROM event_crdt_state WHERE event_id = ?")
                    .bind(0, authId).mapTo(String.class).one();
            Map<String, JsonObject> recs = CrdtProjectionService.extractTableRows(
                    JsonParser.parseString(mergedJson), "scouting_records");

            // Positive control: unique stub record IS reparented with rewritten eventId
            assertThat(recs).containsKey("rec-stub-only");
            assertThat(recs.get("rec-stub-only").get("eventId").getAsString()).isEqualTo(authId);

            // Authoritative signed row MUST NOT be overwritten by older unsigned/stripped stub copy
            JsonObject shared = recs.get("rec-shared");
            assertThat(shared.get("autoScore").getAsInt()).isEqualTo(42);
            assertThat(shared.get("authorPubKey").getAsString()).isEqualTo("pubKeyA");
            assertThat(shared.get("authorSig").getAsString()).isEqualTo("sigA");
        });
    }
}
