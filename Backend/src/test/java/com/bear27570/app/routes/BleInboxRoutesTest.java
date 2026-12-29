package com.bear27570.app.routes;

import com.bear27570.app.model.ScoutingRecord;
import com.bear27570.app.util.EcdsaRecordVerifier;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.javalin.Javalin;
import io.javalin.testtools.JavalinTest;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

class BleInboxRoutesTest {

    private static KeyPair generateP256() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"));
        return kpg.generateKeyPair();
    }

    private static ScoutingRecord makeSignedRecord(
            String id, String eventId, String scoutId, String scoutName,
            int matchNum, int teamNum, int autoScore, KeyPair kp
    ) throws Exception {
        ScoutingRecord r = new ScoutingRecord();
        r.setId(id);
        r.setEventId(eventId);
        r.setScoutId(scoutId);
        r.setScoutName(scoutName);
        r.setMatchNumber(matchNum);
        r.setTeamNumber(teamNum);
        r.setAutoScore(autoScore);
        r.setTeleopScore(30);
        r.setEndgameScore(10);
        r.setTotalScore(autoScore + 40);
        r.setNotes("ble-drop");
        r.setRawData("{}");
        r.setIsBroken(false);
        r.setDeleted(false);
        r.setVersion(1);
        r.setSyncStatus("PENDING");
        r.setCreatedAt("2026-12-29T10:00:00.000Z");
        r.setUpdatedAt("2026-12-29T10:00:00.000Z");

        String canonical = EcdsaRecordVerifier.buildCanonicalPayload(r);
        Signature sig = Signature.getInstance("SHA256withECDSAinP1363Format");
        sig.initSign(kp.getPrivate());
        sig.update(canonical.getBytes(StandardCharsets.UTF_8));
        r.setAuthorPubKey(Base64.getEncoder().encodeToString(kp.getPublic().getEncoded()));
        r.setAuthorSig(Base64.getEncoder().encodeToString(sig.sign()));
        return r;
    }

    @Test
    void roomHashPrefixMatchesSharedGoldenVector() throws Exception {
        Path vecPath = Path.of("..", "shared", "ble-gatt-inbox-vectors.json");
        JsonObject vec = JsonParser.parseString(Files.readString(vecPath, StandardCharsets.UTF_8)).getAsJsonObject();
        assertThat(BleInboxRoutes.computeRoomHashPrefix(vec.get("inviteCode").getAsString()))
                .isEqualTo(vec.get("roomHashPrefix").getAsString());
    }

    @Test
    void rejectsNonLoopbackCallersEvenWithSpoofedForwardedHeader() {
        RouteTestSupport support = new RouteTestSupport("ble_inbox_non_loopback");
        try {
            AtomicReference<String> remoteAddr = new AtomicReference<>("192.168.1.44");
            Gson gson = ApiRoutes.createGson();
            Javalin app = Javalin.create(cfg -> new BleInboxRoutes(support.jdbi, gson, ctx -> remoteAddr.get()).register(cfg.routes));

            JavalinTest.test(app, (server, client) -> {
                var r1 = client.get("/api/system/ble-inbox/events", b -> b.header("X-Forwarded-For", "127.0.0.1"));
                assertThat(r1.code()).isEqualTo(403);

                var r2 = client.get("/api/system/ble-inbox/status", b -> b.header("X-Forwarded-For", "127.0.0.1"));
                assertThat(r2.code()).isEqualTo(403);

                var r3 = client.post("/api/system/ble-inbox/ingest", "{}", b -> b.header("X-Forwarded-For", "127.0.0.1"));
                assertThat(r3.code()).isEqualTo(403);
            });
        } finally {
            support.close();
        }
    }

    @Test
    void ingestsValidSignedRecordsDropsTamperedUnsignedCrossEventDeduplicatesAndTracksReceipts() throws Exception {
        RouteTestSupport support = new RouteTestSupport("ble_inbox_ingest");
        try {
            Gson gson = ApiRoutes.createGson();
            JavalinTest.test(support.app, (server, client) -> {
                RouteTestSupport.RoomFixture fix = RouteTestSupport.setupRoomFixture(client);

                var eventsRes = client.get("/api/system/ble-inbox/events");
                assertThat(eventsRes.code()).isEqualTo(200);
                JsonObject eventsJson = JsonParser.parseString(eventsRes.body().string()).getAsJsonObject();
                JsonArray eventsArr = eventsJson.getAsJsonArray("events");
                assertThat(eventsArr.size()).isEqualTo(1);
                assertThat(eventsArr.get(0).getAsJsonObject().get("roomHashPrefix").getAsString())
                        .isEqualTo(BleInboxRoutes.computeRoomHashPrefix(fix.inviteCode));

                KeyPair scoutAKp = generateP256();
                ScoutingRecord validRec = makeSignedRecord("rec-ble-valid", fix.eventId, fix.scoutAId, "Alice", 1, 27570, 20, scoutAKp);

                ScoutingRecord tamperedRec = makeSignedRecord("rec-ble-tampered", fix.eventId, fix.scoutAId, "Alice", 2, 27570, 20, scoutAKp);
                tamperedRec.setAutoScore(999);

                ScoutingRecord unsignedRec = new ScoutingRecord();
                unsignedRec.setId("rec-ble-unsigned");
                unsignedRec.setEventId(fix.eventId);
                unsignedRec.setScoutId(fix.scoutAId);
                unsignedRec.setMatchNumber(3);
                unsignedRec.setTeamNumber(27570);

                ScoutingRecord crossEventRec = makeSignedRecord("rec-ble-cross", "other-event-id", fix.scoutAId, "Alice", 4, 27570, 15, scoutAKp);

                JsonArray records = new JsonArray();
                records.add(gson.toJsonTree(validRec));
                records.add(gson.toJsonTree(tamperedRec));
                records.add(gson.toJsonTree(unsignedRec));
                records.add(gson.toJsonTree(crossEventRec));

                JsonObject pkg = new JsonObject();
                pkg.addProperty("format", "SCOUTING_PRO_27_SYNC");
                pkg.addProperty("version", 1);
                pkg.addProperty("packetType", "CLIENT_PUSH");
                pkg.addProperty("eventId", fix.eventId);
                JsonObject sender = new JsonObject();
                sender.addProperty("userId", fix.scoutAId);
                sender.addProperty("username", "Alice");
                sender.addProperty("role", "SCOUT");
                pkg.add("sender", sender);
                JsonObject payload = new JsonObject();
                payload.add("records", records);
                // Minimal valid empty CRDT snapshot for non-host sanitization smoke test
                payload.add("crdtSnapshot", JsonParser.parseString("[[{},\"\",0],[{},\"\",0]]"));
                pkg.add("payload", payload);

                JsonObject envelope = new JsonObject();
                envelope.addProperty("packetId", "pkt_ble_test_001");
                envelope.addProperty("sasCode", "9680");
                envelope.add("syncPackage", pkg);

                var ingestRes = client.post("/api/system/ble-inbox/ingest", envelope.toString());
                assertThat(ingestRes.code()).isEqualTo(200);
                JsonObject ingestJson = JsonParser.parseString(ingestRes.body().string()).getAsJsonObject();
                assertThat(ingestJson.get("ok").getAsBoolean()).isTrue();
                assertThat(ingestJson.get("duplicate").getAsBoolean()).isFalse();
                assertThat(ingestJson.get("accepted").getAsInt()).isEqualTo(1);
                assertThat(ingestJson.get("dropped").getAsInt()).isEqualTo(3);

                // Verify record actually persisted in H2
                var listRes = client.get("/api/records?eventId=" + fix.eventId,
                        b -> b.header("Authorization", "Bearer " + fix.hostToken));
                assertThat(listRes.code()).isEqualTo(200);
                String listBody = listRes.body().string();
                assertThat(listBody).contains("rec-ble-valid");
                assertThat(listBody).doesNotContain("rec-ble-tampered");
                assertThat(listBody).doesNotContain("rec-ble-unsigned");
                assertThat(listBody).doesNotContain("rec-ble-cross");

                // Duplicate packetId is idempotent
                var dupRes = client.post("/api/system/ble-inbox/ingest", envelope.toString());
                assertThat(dupRes.code()).isEqualTo(200);
                JsonObject dupJson = JsonParser.parseString(dupRes.body().string()).getAsJsonObject();
                assertThat(dupJson.get("duplicate").getAsBoolean()).isTrue();
                assertThat(dupJson.get("accepted").getAsInt()).isEqualTo(0);

                // Status endpoint exposes receipt ring buffer
                var statusRes = client.get("/api/system/ble-inbox/status");
                assertThat(statusRes.code()).isEqualTo(200);
                JsonObject statusJson = JsonParser.parseString(statusRes.body().string()).getAsJsonObject();
                assertThat(statusJson.get("serviceUuid").getAsString()).isEqualTo(BleInboxRoutes.SERVICE_UUID);
                JsonArray receipts = statusJson.getAsJsonArray("recentReceipts");
                assertThat(receipts.size()).isEqualTo(1);
                assertThat(receipts.get(0).getAsJsonObject().get("packetId").getAsString()).isEqualTo("pkt_ble_test_001");
            });
        } finally {
            support.close();
        }
    }

    @Test
    void rejectsSpoofedSenderUserIdInCrdtSnapshotWithoutSignedRecordProof() throws Exception {
        RouteTestSupport support = new RouteTestSupport("ble_inbox_spoof_crdt");
        try {
            JavalinTest.test(support.app, (server, client) -> {
                RouteTestSupport.RoomFixture fix = RouteTestSupport.setupRoomFixture(client);

                // Seed a team tag owned by scoutA directly in DB (column is `tag`, not `label`)
                support.jdbi.useHandle(handle -> handle.createUpdate("""
                        INSERT INTO team_tags (id, event_id, team_number, tag, color, is_preset, created_by)
                        VALUES ('tag-alice-1', :eventId, 27570, 'AliceTag', '#39FF14', FALSE, :createdBy)
                        """)
                        .bind("eventId", fix.eventId)
                        .bind("createdBy", fix.scoutAId)
                        .execute());

                // Attempt to impersonate scoutA in BLE packet with NO signed records, trying to overwrite
                // scoutA's team_tag and inject an unsigned scouting record owned by scoutA.
                String spoofedSnapshot = """
                        [
                          [
                            {
                              "team_tags": [
                                {
                                  "27570::alicetag": [
                                    {
                                      "id": ["tag-alice-1", "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "eventId": ["%s", "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "teamNumber": [27570, "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "tag": ["AliceTag", "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "color": ["#ff0000", "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "isPreset": [false, "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "active": [false, "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "createdBy": ["%s", "2026-12-29T12:00:00.000Z-0001-spoof"]
                                    },
                                    "2026-12-29T12:00:00.000Z-0001-spoof"
                                  ]
                                },
                                "2026-12-29T12:00:00.000Z-0001-spoof"
                              ],
                              "scouting_records": [
                                {
                                  "rec-spoofed-unsigned": [
                                    {
                                      "id": ["rec-spoofed-unsigned", "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "eventId": ["%s", "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "scoutId": ["%s", "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "scoutName": ["Alice", "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "matchNumber": [9, "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "teamNumber": [27570, "2026-12-29T12:00:00.000Z-0001-spoof"],
                                      "autoScore": [99, "2026-12-29T12:00:00.000Z-0001-spoof"]
                                    },
                                    "2026-12-29T12:00:00.000Z-0001-spoof"
                                  ]
                                },
                                "2026-12-29T12:00:00.000Z-0001-spoof"
                              ]
                            },
                            "2026-12-29T12:00:00.000Z-0001-spoof"
                          ],
                          [{}, ""]
                        ]
                        """.formatted(fix.eventId, fix.scoutAId, fix.eventId, fix.scoutAId);

                JsonObject pkg = new JsonObject();
                pkg.addProperty("format", "SCOUTING_PRO_27_SYNC");
                pkg.addProperty("version", 1);
                pkg.addProperty("packetType", "CLIENT_PUSH");
                pkg.addProperty("eventId", fix.eventId);
                JsonObject sender = new JsonObject();
                sender.addProperty("userId", fix.scoutAId);
                sender.addProperty("username", "Alice");
                sender.addProperty("role", "SCOUT");
                pkg.add("sender", sender);
                JsonObject payload = new JsonObject();
                payload.add("records", new JsonArray());
                payload.add("crdtSnapshot", JsonParser.parseString(spoofedSnapshot));
                pkg.add("payload", payload);

                JsonObject envelope = new JsonObject();
                envelope.addProperty("packetId", "pkt_ble_spoof_001");
                envelope.addProperty("sasCode", "1234");
                envelope.add("syncPackage", pkg);

                var res = client.post("/api/system/ble-inbox/ingest", envelope.toString());
                assertThat(res.code()).isEqualTo(200);

                // Verify Alice's existing team tag was NOT deleted or mutated by spoofed senderUserId
                String tagValue = support.jdbi.withHandle(handle ->
                        handle.createQuery("SELECT tag FROM team_tags WHERE id = 'tag-alice-1'")
                                .mapTo(String.class)
                                .one());
                assertThat(tagValue).isEqualTo("AliceTag");
                String tagColor = support.jdbi.withHandle(handle ->
                        handle.createQuery("SELECT color FROM team_tags WHERE id = 'tag-alice-1'")
                                .mapTo(String.class)
                                .one());
                assertThat(tagColor).isEqualTo("#39FF14");

                // Verify unsigned spoofed scouting record was NOT projected into H2
                Integer spoofCount = support.jdbi.withHandle(handle ->
                        handle.createQuery("SELECT COUNT(*) FROM scouting_records WHERE id = 'rec-spoofed-unsigned'")
                                .mapTo(Integer.class)
                                .one());
                assertThat(spoofCount).isZero();
            });
        } finally {
            support.close();
        }
    }
}
