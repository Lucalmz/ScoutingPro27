package com.bear27570.app.routes;

import com.bear27570.app.routes.RouteTestSupport.RoomFixture;
import com.bear27570.app.util.FtcApiClient;
import com.bear27570.app.util.InviteCodeUtil;
import com.google.gson.Gson;
import com.sun.net.httpserver.HttpServer;
import io.javalin.Javalin;
import io.javalin.testtools.JavalinTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

class EventRoutesTest {

    private HttpServer mockFtcServer;
    private AtomicInteger upstreamEventCalls;
    private RouteTestSupport support;

    @BeforeEach
    void setUp() throws Exception {
        upstreamEventCalls = new AtomicInteger(0);
        mockFtcServer = HttpServer.create(new InetSocketAddress(0), 0);
        mockFtcServer.createContext("/v2.0/2026/events", exchange -> {
            upstreamEventCalls.incrementAndGet();
            byte[] bytes = "{\"events\":[{\"code\":\"CNCMP\",\"name\":\"China Championship\"}],\"eventCount\":1}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        mockFtcServer.start();
        int mockPort = mockFtcServer.getAddress().getPort();

        FtcApiClient mockFtcClient = new FtcApiClient("http://127.0.0.1:" + mockPort, "user", "pass");
        support = new RouteTestSupport("test_event_routes", mockFtcClient);
    }

    @AfterEach
    void tearDown() {
        if (support != null) {
            support.close();
        }
        if (mockFtcServer != null) {
            mockFtcServer.stop(0);
        }
    }

    @Test
    void testCreateEvent() {
        JavalinTest.test(support.app, (server, client) -> {
            var regResponse = client.post("/api/user/register", "{\"username\":\"bob\", \"password\":\"secret\"}");
            String body = regResponse.body().string();
            String token = body.split("\"token\":\"")[1].split("\"")[0];

            var response = client.post("/api/events", "{\"name\":\"Championship\"}", builder -> {
                builder.header("Authorization", "Bearer " + token);
            });
            assertThat(response.code()).isEqualTo(200);
            String evtBody = response.body().string();
            assertThat(evtBody).contains("inviteCode");
            String inviteCode = evtBody.split("\"inviteCode\":\"")[1].split("\"")[0];
            assertThat(inviteCode).hasSize(7);
            assertThat(InviteCodeUtil.isValidV2(inviteCode)).isTrue();
        });
    }

    @Test
    void testIdempotentJoinEvent() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture fix = RouteTestSupport.setupRoomFixture(client);

            var joinAgain1 = client.post("/api/events/join", "{\"inviteCode\":\"" + fix.inviteCode + "\"}", b -> b.header("Authorization", "Bearer " + fix.scoutAToken));
            assertThat(joinAgain1.code()).isEqualTo(200);

            var joinAgain2 = client.post("/api/events/join", "{\"inviteCode\":\"" + fix.inviteCode + "\"}", b -> b.header("Authorization", "Bearer " + fix.scoutAToken));
            assertThat(joinAgain2.code()).isEqualTo(200);

            support.jdbi.useHandle(handle -> {
                Long count = handle.createQuery("SELECT COUNT(*) FROM event_users WHERE event_id = :eventId AND user_id = :userId")
                        .bind("eventId", fix.eventId)
                        .bind("userId", fix.scoutAId)
                        .mapTo(Long.class)
                        .one();
                assertThat(count).isEqualTo(1L);
            });
        });
    }

    @Test
    void testDistributedMultiDeviceJoinAndStubSync() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture fix = RouteTestSupport.setupRoomFixture(client);

            String unknownCode = InviteCodeUtil.upgradeLegacyCode("EXTNET");

            // 1. Default join without allowOfflineStub MUST return 404 and create NO stub in DB
            var defaultJoinRes = client.post("/api/events/join", "{\"inviteCode\":\"" + unknownCode + "\"}",
                    b -> b.header("Authorization", "Bearer " + fix.scoutAToken));
            assertThat(defaultJoinRes.code()).isEqualTo(404);
            support.jdbi.useHandle(h -> {
                Long count = h.createQuery("SELECT COUNT(*) FROM events WHERE id = :id")
                        .bind("id", "ext_" + unknownCode).mapTo(Long.class).one();
                assertThat(count).isZero();
            });

            // 2. Loopback allowOfflineStub with invalid checksum / legacy 6-char MUST return 400
            var badChecksumRes = client.post("/api/events/join",
                    "{\"inviteCode\":\"EXTNETA\",\"allowOfflineStub\":true}",
                    b -> b.header("Authorization", "Bearer " + fix.scoutAToken));
            assertThat(badChecksumRes.code()).isEqualTo(400);
            assertThat(badChecksumRes.body().string()).contains("checksum");

            var legacyStubRes = client.post("/api/events/join",
                    "{\"inviteCode\":\"EXTNET\",\"allowOfflineStub\":true}",
                    b -> b.header("Authorization", "Bearer " + fix.scoutAToken));
            assertThat(legacyStubRes.code()).isEqualTo(400);

            // 3. Loopback allowOfflineStub with valid 7-char checksum creates ext_<CODE> stub
            var joinRes = client.post("/api/events/join",
                    "{\"inviteCode\":\"" + unknownCode + "\",\"allowOfflineStub\":true}",
                    b -> b.header("Authorization", "Bearer " + fix.scoutAToken));
            assertThat(joinRes.code()).isEqualTo(200);
            String body = joinRes.body().string();
            assertThat(body).contains("ext_" + unknownCode);
            assertThat(body).contains("Remote Event (" + unknownCode + ")");

            String officialSyncPayload = "{"
                    + "\"id\":\"evt_official_999\","
                    + "\"name\":\"Official FTC Championship\","
                    + "\"inviteCode\":\"" + unknownCode + "\","
                    + "\"hostId\":\"host_external_uuid\","
                    + "\"ftcYear\":2026,"
                    + "\"ftcEventCode\":\"CNCMP\""
                    + "}";
            var syncRes = client.post("/api/events/external-sync", officialSyncPayload, b -> b.header("Authorization", "Bearer " + fix.scoutAToken));
            assertThat(syncRes.code()).isEqualTo(200);
            String syncBody = syncRes.body().string();
            assertThat(syncBody).contains("evt_official_999");
            assertThat(syncBody).contains("Official FTC Championship");

            support.jdbi.useHandle(handle -> {
                var stub = handle.createQuery("SELECT * FROM events WHERE id = :id")
                        .bind("id", "ext_" + unknownCode).mapToMap().findOne();
                assertThat(stub).isEmpty();

                var official = handle.createQuery("SELECT * FROM events WHERE id = 'evt_official_999'").mapToMap().one();
                assertThat(official.get("name")).isEqualTo("Official FTC Championship");

                Long count = handle.createQuery("SELECT COUNT(*) FROM event_users WHERE event_id = 'evt_official_999' AND user_id = :u")
                        .bind("u", fix.scoutAId).mapTo(Long.class).one();
                assertThat(count).isEqualTo(1L);
            });
        });
    }

    @Test
    void testNonLoopbackAllowOfflineStubRejectedWith403() {
        Javalin lanApp = Javalin.create(config -> {
            config.routes.before("/api/*", ctx -> {
                ctx.attribute("userId", "u-lan");
                ctx.attribute("username", "LanUser");
            });
            new EventRoutes(support.jdbi, new Gson(), new FtcApiClient(), ctx -> "192.168.1.42").register(config.routes);
        });
        support.jdbi.useHandle(h ->
                h.execute("INSERT INTO users (id, username, password) VALUES ('u-lan', 'LanUser', 'pw')"));

        JavalinTest.test(lanApp, (server, client) -> {
            String validCode = InviteCodeUtil.generate();
            var res = client.post("/api/events/join",
                    "{\"inviteCode\":\"" + validCode + "\",\"allowOfflineStub\":true}");
            assertThat(res.code()).isEqualTo(403);
            assertThat(res.body().string()).contains("loopback");
        });
    }

    @Test
    void testLegacy6RoomTransitionJoinAndOneWayUpgrade() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture f = RouteTestSupport.setupRoomFixture(client);
            String legacy6 = "ABCDEF";
            String upgraded7 = InviteCodeUtil.upgradeLegacyCode(legacy6);

            // Insert a legacy 6-char authoritative room directly
            support.jdbi.useHandle(h ->
                    h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-leg-6', 'Legacy Event', ?, ?)",
                            legacy6, f.hostId));

            // 1. One-way deterministic upgrade legacy6 -> legacy6 + check succeeds for Host
            String upgradePayload = "{\"id\":\"evt-leg-6\",\"name\":\"Legacy Event\",\"inviteCode\":\"" + upgraded7 + "\",\"hostId\":\"" + f.hostId + "\"}";
            var upRes = client.post("/api/events/external-sync", upgradePayload,
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(upRes.code()).isEqualTo(200);
            assertThat(upRes.body().string()).contains(upgraded7);

            // 2. Downgrading 7 -> 6 MUST be rejected with 400
            String downgradePayload = "{\"id\":\"evt-leg-6\",\"name\":\"Legacy Event\",\"inviteCode\":\"" + legacy6 + "\",\"hostId\":\"" + f.hostId + "\"}";
            var downRes = client.post("/api/events/external-sync", downgradePayload,
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(downRes.code()).isEqualTo(400);
            assertThat(downRes.body().string()).contains("inviteCode is immutable");

            // 3. Joining with legacy 6-char code hits the upgraded authoritative 7-char room on host DB
            var joinOldRes = client.post("/api/events/join", "{\"inviteCode\":\"" + legacy6 + "\"}",
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken));
            assertThat(joinOldRes.code()).isEqualTo(200);
            assertThat(joinOldRes.body().string()).contains(upgraded7);

            // 4. Unknown legacy 6-char code MUST still return 404 (no auto-appending for unknown rooms)
            var unknownLegacyRes = client.post("/api/events/join", "{\"inviteCode\":\"ZZZZZZ\"}",
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken));
            assertThat(unknownLegacyRes.code()).isEqualTo(404);
        });
    }

    @Test
    void testCheckEventExistsAuthValidationAndLegacyTransition() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture f = RouteTestSupport.setupRoomFixture(client);

            // Unauthenticated request MUST return 401
            assertThat(client.get("/api/events/check?inviteCode=" + f.inviteCode).code()).isEqualTo(401);

            // Missing query param returns 400
            assertThat(client.get("/api/events/check", b -> b.header("Authorization", "Bearer " + f.outsiderToken)).code())
                    .isEqualTo(400);

            // Existing authoritative room returns 200 {"exists":true} without leaking metadata
            var foundRes = client.get("/api/events/check?inviteCode=" + f.inviteCode,
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(foundRes.code()).isEqualTo(200);
            String foundBody = foundRes.body().string();
            assertThat(foundBody).isEqualTo("{\"exists\":true}");

            // Missing room returns 200 {"exists":false} (no 404 console error)
            String missingCode = InviteCodeUtil.generate();
            var missingRes = client.get("/api/events/check?inviteCode=" + missingCode,
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(missingRes.code()).isEqualTo(200);
            assertThat(missingRes.body().string()).isEqualTo("{\"exists\":false}");

            // Legacy 6-char code matching an upgraded authoritative 7-char room returns true
            String legacy6 = "H7K3M9";
            String upgraded7 = InviteCodeUtil.upgradeLegacyCode(legacy6);
            support.jdbi.useHandle(h ->
                    h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-chk-leg', 'Leg', ?, ?)",
                            upgraded7, f.hostId));
            var legacyRes = client.get("/api/events/check?inviteCode=" + legacy6,
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(legacyRes.code()).isEqualTo(200);
            assertThat(legacyRes.body().string()).isEqualTo("{\"exists\":true}");

            // Invalid chars return {"exists":false}
            var invalidRes = client.get("/api/events/check?inviteCode=bad!code",
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(invalidRes.code()).isEqualTo(200);
            assertThat(invalidRes.body().string()).isEqualTo("{\"exists\":false}");
        });
    }

    @Test
    void testExternalSyncBlocksRawLegacyCodeHijackAndReturns409OnUpgradedCollision() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture f = RouteTestSupport.setupRoomFixture(client);
            String legacy6 = "JKLMNP";
            String upgraded7 = InviteCodeUtil.upgradeLegacyCode(legacy6);

            // Seed existing authoritative 6-char room owned by Host
            support.jdbi.useHandle(h ->
                    h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-raw-owner', 'Owner Event', ?, ?)",
                            legacy6, f.hostId));

            // 1. Rogue user submitting the existing 6-char code under a brand-new event ID MUST be rejected (403)
            //    by the existingRawByCode check before any legacy upgrade attempt.
            String hijackPayload = "{\"id\":\"evt-rogue-new\",\"name\":\"Hijack Attempt\",\"inviteCode\":\"" + legacy6 + "\",\"hostId\":\"" + f.outsiderId + "\"}";
            var hijackRes = client.post("/api/events/external-sync", hijackPayload,
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(hijackRes.code()).isEqualTo(403);
            assertThat(hijackRes.body().string()).contains("immutable");
            support.jdbi.useHandle(h -> {
                Long rogueCount = h.createQuery("SELECT COUNT(*) FROM events WHERE id = 'evt-rogue-new'").mapTo(Long.class).one();
                assertThat(rogueCount).isZero();
            });

            // 2. When the target upgraded 7-char code is already occupied by another authoritative event,
            //    upgrading the legacy 6-char room via external-sync MUST return 409 Conflict.
            support.jdbi.useHandle(h ->
                    h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-target-taken', 'Taken Room', ?, ?)",
                            upgraded7, f.hostId));
            String collidePayload = "{\"id\":\"evt-raw-owner\",\"name\":\"Owner Event\",\"inviteCode\":\"" + upgraded7 + "\",\"hostId\":\"" + f.hostId + "\"}";
            var collideRes = client.post("/api/events/external-sync", collidePayload,
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(collideRes.code()).isEqualTo(409);
            assertThat(collideRes.body().string()).contains("already occupied");

            // 3. Reject incoming placeholder stubs (ext_* id or external_host hostId) with 400 and zero DB writes
            //    so remote LAN clients cannot bypass POST /api/events/join loopback + Luhn32 stub gates.
            String stubIdPayload = "{\"id\":\"ext_" + legacy6 + "\",\"name\":\"Stub\",\"inviteCode\":\"" + legacy6 + "\",\"hostId\":\"external_host\"}";
            var stubIdRes = client.post("/api/events/external-sync", stubIdPayload,
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(stubIdRes.code()).isEqualTo(400);
            assertThat(stubIdRes.body().string()).contains("placeholder stubs cannot be synced via external-sync");

            String stubHostPayload = "{\"id\":\"evt-stub-host-only\",\"name\":\"Stub Host\",\"inviteCode\":\"" + legacy6 + "\",\"hostId\":\"external_host\"}";
            var stubHostRes = client.post("/api/events/external-sync", stubHostPayload,
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(stubHostRes.code()).isEqualTo(400);
            assertThat(stubHostRes.body().string()).contains("placeholder stubs cannot be synced via external-sync");

            support.jdbi.useHandle(h -> {
                Long stubCount = h.createQuery("SELECT COUNT(*) FROM events WHERE id IN (?, 'evt-stub-host-only')")
                        .bind(0, "ext_" + legacy6)
                        .mapTo(Long.class)
                        .one();
                assertThat(stubCount).isZero();
            });
        });
    }

    @Test
    void testFtcConfigInvalidYearReturns400() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture f = RouteTestSupport.setupRoomFixture(client);

            var invalidRes = client.put("/api/events/" + f.eventId + "/ftc-config",
                    "{\"ftcYear\":\"invalid_year\",\"ftcEventCode\":\"TEST\"}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(invalidRes.code()).isEqualTo(400);
            assertThat(invalidRes.body().string()).contains("Invalid ftcYear format");
        });
    }

    @Test
    void testFtcConfigRejectsNonExistentEventCodeBiobuzz26() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture f = RouteTestSupport.setupRoomFixture(client);

            var res = client.put("/api/events/" + f.eventId + "/ftc-config",
                    "{\"ftcYear\":2026,\"ftcEventCode\":\"BIOBUZZ26\"}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(res.code()).isEqualTo(400);
            assertThat(res.body().string()).contains("FTC 官方赛事代码不存在: BIOBUZZ26 (赛季 2026)");
            assertThat(upstreamEventCalls.get()).isGreaterThanOrEqualTo(1);

            support.jdbi.useHandle(handle -> {
                var code = handle.createQuery("SELECT ftc_event_code FROM events WHERE id = ?")
                        .bind(0, f.eventId)
                        .mapTo(String.class)
                        .findOne();
                assertThat(code).isEmpty();
            });
        });
    }

    @Test
    void testFtcConfigUnbindClearsEventCode() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture f = RouteTestSupport.setupRoomFixture(client);

            var bindRes = client.put("/api/events/" + f.eventId + "/ftc-config",
                    "{\"ftcYear\":2026,\"ftcEventCode\":\"CNCMP\"}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(bindRes.code()).isEqualTo(200);

            support.jdbi.useHandle(handle -> {
                var boundCode = handle.createQuery("SELECT ftc_event_code FROM events WHERE id = ?")
                        .bind(0, f.eventId)
                        .mapTo(String.class)
                        .findOne();
                assertThat(boundCode).contains("CNCMP");
            });

            var unbindRes = client.put("/api/events/" + f.eventId + "/ftc-config",
                    "{\"ftcYear\":null,\"ftcEventCode\":null}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(unbindRes.code()).isEqualTo(200);

            support.jdbi.useHandle(handle -> {
                var code = handle.createQuery("SELECT ftc_event_code FROM events WHERE id = ?")
                        .bind(0, f.eventId)
                        .mapTo(String.class)
                        .findOne();
                assertThat(code).isEmpty();
            });
        });
    }

    @Test
    void testCreateEventNameBoundsExternalSyncAntiHijackAndMemberIsolation() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture f = RouteTestSupport.setupRoomFixture(client);

            // 1. POST /api/events rejects blank and >100-char names with 400
            var blankRes = client.post("/api/events", "{\"name\":\"   \"}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(blankRes.code()).isEqualTo(400);
            assertThat(blankRes.body().string()).contains("Event name is required");

            var overlongRes = client.post("/api/events", "{\"name\":\"" + "X".repeat(101) + "\"}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(overlongRes.code()).isEqualTo(400);
            assertThat(overlongRes.body().string()).contains("Event name cannot exceed 100 characters");

            // 2. Positive precondition: Host bans team 11115; ScoutA (member) can read banned-teams & members
            assertThat(client.post("/api/events/" + f.eventId + "/banned-teams", "{\"teamNumber\":11115}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken)).code()).isEqualTo(200);

            var memberBannedRes = client.get("/api/events/" + f.eventId + "/banned-teams",
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken));
            assertThat(memberBannedRes.code()).isEqualTo(200);
            assertThat(memberBannedRes.body().string()).contains("11115");

            var memberListRes = client.get("/api/events/" + f.eventId + "/members",
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken));
            assertThat(memberListRes.code()).isEqualTo(200);
            assertThat(memberListRes.body().string()).contains(f.hostId);

            // Negative assertions: Outsider (authenticated non-member) receives 403 on both
            var outsiderBannedRes = client.get("/api/events/" + f.eventId + "/banned-teams",
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(outsiderBannedRes.code()).isEqualTo(403);

            var outsiderMembersRes = client.get("/api/events/" + f.eventId + "/members",
                    b -> b.header("Authorization", "Bearer " + f.outsiderToken));
            assertThat(outsiderMembersRes.code()).isEqualTo(403);

            // 3. POST /api/events/external-sync anti-hijack guards
            String hijackHostPayload = "{\"id\":\"" + f.eventId + "\",\"name\":\"Hijacked\",\"inviteCode\":\"" + f.inviteCode + "\",\"hostId\":\"" + f.scoutAId + "\"}";
            var hijackRes = client.post("/api/events/external-sync", hijackHostPayload,
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken));
            assertThat(hijackRes.code()).isEqualTo(403);
            assertThat(hijackRes.body().string()).contains("Cannot hijack host ownership");

            String overwriteLocalHostEvent = "{\"id\":\"" + f.eventId + "\",\"name\":\"Tampered Name\",\"inviteCode\":\"" + f.inviteCode + "\",\"hostId\":\"" + f.hostId + "\"}";
            var overwriteRes = client.post("/api/events/external-sync", overwriteLocalHostEvent,
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken));
            assertThat(overwriteRes.code()).isEqualTo(403);
            assertThat(overwriteRes.body().string()).contains("Only the event host can modify an authoritative local event");

            String stealInviteCodePayload = "{\"id\":\"evt_rogue_steal\",\"name\":\"Rogue Event\",\"inviteCode\":\"" + f.inviteCode + "\",\"hostId\":\"" + f.scoutAId + "\"}";
            var stealCodeRes = client.post("/api/events/external-sync", stealInviteCodePayload,
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken));
            assertThat(stealCodeRes.code()).isEqualTo(403);
            assertThat(stealCodeRes.body().string()).contains("cannot overwrite invite code of an existing event");

            // Even the event Host CANNOT mutate an existing event's inviteCode or reassign it to another event ID
            String hostMutateInviteCode = "{\"id\":\"" + f.eventId + "\",\"name\":\"Host Rename\",\"inviteCode\":\"NEW999\",\"hostId\":\"" + f.hostId + "\"}";
            var hostMutateRes = client.post("/api/events/external-sync", hostMutateInviteCode,
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(hostMutateRes.code()).isEqualTo(400);
            assertThat(hostMutateRes.body().string()).contains("inviteCode is immutable");

            String hostReassignInviteCode = "{\"id\":\"evt_host_second\",\"name\":\"Second Event\",\"inviteCode\":\"" + f.inviteCode + "\",\"hostId\":\"" + f.hostId + "\"}";
            var hostReassignRes = client.post("/api/events/external-sync", hostReassignInviteCode,
                    b -> b.header("Authorization", "Bearer " + f.hostToken));
            assertThat(hostReassignRes.code()).isEqualTo(403);
            assertThat(hostReassignRes.body().string()).contains("inviteCode is immutable");

            // Verify authoritative event remains intact in DB
            support.jdbi.useHandle(h -> {
                var row = h.createQuery("SELECT host_id, invite_code FROM events WHERE id = ?")
                        .bind(0, f.eventId).mapToMap().one();
                assertThat(row.get("host_id")).isEqualTo(f.hostId);
                assertThat(row.get("invite_code")).isEqualTo(f.inviteCode);
            });
        });
    }

    @Test
    void testBanAndUnbanTeamPermissionsAndValidation() {
        JavalinTest.test(support.app, (server, client) -> {
            RoomFixture f = RouteTestSupport.setupRoomFixture(client);

            // Non-host cannot ban or unban; invalid formats return 400; missing event returns 404
            assertThat(client.post("/api/events/" + f.eventId + "/banned-teams", "{\"teamNumber\":27570}",
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken)).code()).isEqualTo(403);
            assertThat(client.post("/api/events/" + f.eventId + "/banned-teams", "{\"teamNumber\":\"not-a-num\"}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken)).code()).isEqualTo(400);

            assertThat(client.post("/api/events/" + f.eventId + "/banned-teams", "{\"teamNumber\":27570}",
                    b -> b.header("Authorization", "Bearer " + f.hostToken)).code()).isEqualTo(200);
            assertThat(client.get("/api/events/" + f.eventId + "/banned-teams",
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken)).body().string()).contains("27570");

            assertThat(client.delete("/api/events/" + f.eventId + "/banned-teams/27570", null,
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken)).code()).isEqualTo(403);
            assertThat(client.delete("/api/events/" + f.eventId + "/banned-teams/abc", null,
                    b -> b.header("Authorization", "Bearer " + f.hostToken)).code()).isEqualTo(400);
            assertThat(client.delete("/api/events/missing-evt/banned-teams/27570", null,
                    b -> b.header("Authorization", "Bearer " + f.hostToken)).code()).isEqualTo(404);

            assertThat(client.delete("/api/events/" + f.eventId + "/banned-teams/27570", null,
                    b -> b.header("Authorization", "Bearer " + f.hostToken)).code()).isEqualTo(200);
            assertThat(client.get("/api/events/" + f.eventId + "/banned-teams",
                    b -> b.header("Authorization", "Bearer " + f.scoutAToken)).body().string()).doesNotContain("27570");
        });
    }
}
