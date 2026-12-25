package com.bear27570.app.util;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

class FtcApiClientTest {

    private HttpServer mockServer;
    private int mockPort;

    @BeforeEach
    void setUp() throws Exception {
        mockServer = HttpServer.create(new InetSocketAddress(0), 0);
        mockPort = mockServer.getAddress().getPort();
        mockServer.start();
    }

    @AfterEach
    void tearDown() {
        if (mockServer != null) {
            mockServer.stop(0);
        }
    }

    @Test
    void testPenaltyAndNonPenaltyScoreNormalization() throws Exception {
        // Mock FTC Events API response for /v2.0/2025/matches/TEST_EVENT
        String mockResponse = "{\n" +
                "  \"matches\": [\n" +
                "    {\n" +
                "      \"matchNumber\": 1,\n" +
                "      \"tournamentLevel\": \"QUALIFICATION\",\n" +
                "      \"scoreRedFinal\": 151,\n" +
                "      \"scoreRedFoul\": 5,\n" +
                "      \"scoreBlueFinal\": 157,\n" +
                "      \"scoreBlueFoul\": 15,\n" +
                "      \"teams\": [\n" +
                "        { \"teamNumber\": 19666, \"station\": \"Red1\", \"dq\": false, \"onField\": true },\n" +
                "        { \"teamNumber\": 30319, \"station\": \"Red2\", \"dq\": false, \"onField\": true },\n" +
                "        { \"teamNumber\": 25720, \"station\": \"Blue1\", \"dq\": false, \"onField\": true },\n" +
                "        { \"teamNumber\": 19705, \"station\": \"Blue2\", \"dq\": false, \"onField\": true }\n" +
                "      ]\n" +
                "    }\n" +
                "  ]\n" +
                "}";

        mockServer.createContext("/v2.0/2025/matches/TEST_EVENT", exchange -> {
            byte[] bytes = mockResponse.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        JsonArray matches = client.fetchNormalizedMatches(2025, "TEST_EVENT", "qual");

        assertThat(matches).hasSize(1);
        JsonObject match = matches.get(0).getAsJsonObject();
        assertThat(match.get("matchNum").getAsInt()).isEqualTo(1);
        assertThat(match.get("tournamentLevel").getAsString()).isEqualTo("QUALIFICATION");

        JsonObject scores = match.getAsJsonObject("scores");
        assertThat(scores).isNotNull();

        // 罚分计算与净得分映射校验：
        // Red totalPointsNp = scoreRedFinal (151) - scoreBlueFoul (15) = 136
        // Red penaltyPointsCommitted = scoreRedFoul (5)
        JsonObject red = scores.getAsJsonObject("red");
        assertThat(red.get("totalPointsNp").getAsInt()).isEqualTo(136);
        assertThat(red.get("penaltyPointsCommitted").getAsInt()).isEqualTo(5);
        assertThat(red.get("finalScore").getAsInt()).isEqualTo(151);

        // Blue totalPointsNp = scoreBlueFinal (157) - scoreRedFoul (5) = 152
        // Blue penaltyPointsCommitted = scoreBlueFoul (15)
        JsonObject blue = scores.getAsJsonObject("blue");
        assertThat(blue.get("totalPointsNp").getAsInt()).isEqualTo(152);
        assertThat(blue.get("penaltyPointsCommitted").getAsInt()).isEqualTo(15);
        assertThat(blue.get("finalScore").getAsInt()).isEqualTo(157);

        // Teams check
        JsonArray teams = match.getAsJsonArray("teams");
        assertThat(teams).hasSize(4);
        assertThat(teams.get(0).getAsJsonObject().get("teamNumber").getAsInt()).isEqualTo(19666);
        assertThat(teams.get(0).getAsJsonObject().get("alliance").getAsString()).isEqualTo("Red");
        assertThat(teams.get(2).getAsJsonObject().get("teamNumber").getAsInt()).isEqualTo(25720);
        assertThat(teams.get(2).getAsJsonObject().get("alliance").getAsString()).isEqualTo("Blue");
    }

    @Test
    void testCacheAndIfModifiedSince304Support() throws Exception {
        AtomicInteger serverCallCount = new AtomicInteger(0);
        java.util.concurrent.atomic.AtomicReference<String> seenIfModifiedSince = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicReference<String> seenIfNoneMatch = new java.util.concurrent.atomic.AtomicReference<>();

        String responseBody = "{\n" +
                "  \"matches\": [\n" +
                "    {\n" +
                "      \"matchNumber\": 2,\n" +
                "      \"tournamentLevel\": \"QUALIFICATION\",\n" +
                "      \"scoreRedFinal\": 200,\n" +
                "      \"scoreRedFoul\": 10,\n" +
                "      \"scoreBlueFinal\": 180,\n" +
                "      \"scoreBlueFoul\": 0,\n" +
                "      \"teams\": []\n" +
                "    }\n" +
                "  ]\n" +
                "}";

        mockServer.createContext("/v2.0/2025/matches/CACHE_EVENT", exchange -> {
            serverCallCount.incrementAndGet();
            String ifModifiedSince = exchange.getRequestHeaders().getFirst("If-Modified-Since");
            String ifNoneMatch = exchange.getRequestHeaders().getFirst("If-None-Match");
            seenIfModifiedSince.set(ifModifiedSince);
            seenIfNoneMatch.set(ifNoneMatch);
            if ("Thu, 20 Aug 2026 12:00:00 GMT".equals(ifModifiedSince)
                    && "\"etag-12345\"".equals(ifNoneMatch)) {
                exchange.sendResponseHeaders(304, -1);
                return;
            }

            byte[] bytes = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.getResponseHeaders().set("Last-Modified", "Thu, 20 Aug 2026 12:00:00 GMT");
            exchange.getResponseHeaders().set("ETag", "\"etag-12345\"");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        java.util.concurrent.atomic.AtomicLong nowMillis = new java.util.concurrent.atomic.AtomicLong(1_000_000L);
        java.time.Clock mutableClock = new java.time.Clock() {
            @Override
            public java.time.ZoneId getZone() {
                return java.time.ZoneOffset.UTC;
            }

            @Override
            public java.time.Clock withZone(java.time.ZoneId zone) {
                return this;
            }

            @Override
            public java.time.Instant instant() {
                return java.time.Instant.ofEpochMilli(nowMillis.get());
            }

            @Override
            public long millis() {
                return nowMillis.get();
            }
        };

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken", 45_000L, mutableClock);

        // 1st request -> fetches 200 OK from server (count = 1)
        JsonArray matches1 = client.fetchNormalizedMatches(2025, "CACHE_EVENT", "qual");
        assertThat(matches1).hasSize(1);
        assertThat(serverCallCount.get()).isEqualTo(1);
        assertThat(seenIfModifiedSince.get()).isNull();
        assertThat(seenIfNoneMatch.get()).isNull();

        // 2nd request before TTL expiry -> hits in-memory cache without HTTP call (count stays 1)
        nowMillis.addAndGet(10_000L);
        JsonArray matches2 = client.fetchNormalizedMatches(2025, "CACHE_EVENT", "qual");
        assertThat(matches2).hasSize(1);
        assertThat(serverCallCount.get()).isEqualTo(1);

        // 3rd request after TTL expires -> sends If-Modified-Since + If-None-Match, gets 304, preserves data (count = 2)
        nowMillis.addAndGet(36_000L); // total elapsed: 46,000ms > 45,000ms
        JsonArray matches3 = client.fetchNormalizedMatches(2025, "CACHE_EVENT", "qual");
        assertThat(matches3).hasSize(1);
        assertThat(serverCallCount.get()).isEqualTo(2);
        assertThat(seenIfModifiedSince.get()).isEqualTo("Thu, 20 Aug 2026 12:00:00 GMT");
        assertThat(seenIfNoneMatch.get()).isEqualTo("\"etag-12345\"");

        // 4th request immediately after 304 -> TTL refreshed, hits cache (count stays 2)
        JsonArray matches4 = client.fetchNormalizedMatches(2025, "CACHE_EVENT", "qual");
        assertThat(matches4).hasSize(1);
        assertThat(serverCallCount.get()).isEqualTo(2);
    }

    @Test
    void testEventExistsReturnsTrueWhenEventFound() throws Exception {
        String responseBody = "{\"events\":[{\"code\":\"CNCMPLB\",\"name\":\"China Championship\"}],\"eventCount\":1}";
        mockServer.createContext("/v2.0/2025/events", exchange -> {
            byte[] bytes = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        assertThat(client.eventExists(2025, "CNCMPLB")).isTrue();
        assertThat(client.eventExists(2025, "cncmplb")).isTrue();
    }

    @Test
    void testEventExistsReturnsFalseWhen404OrNotFound() throws Exception {
        mockServer.createContext("/v2.0/2026/events", exchange -> {
            exchange.sendResponseHeaders(404, -1);
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        assertThat(client.eventExists(2026, "BIOBUZZ26")).isFalse();
    }

    @Test
    void testEventExistsReturnsFalseWhenEmptyList() throws Exception {
        String responseBody = "{\"events\":[],\"eventCount\":0}";
        mockServer.createContext("/v2.0/2025/events", exchange -> {
            byte[] bytes = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        assertThat(client.eventExists(2025, "NO_SUCH_EVENT")).isFalse();
    }

    @Test
    void testPascalCaseUpstreamFtcApiSupport() throws Exception {
        String pascalRankings = "{\"Rankings\":[{\"Rank\":1,\"TeamNumber\":27570,\"SortOrder1\":140.0}]}";
        mockServer.createContext("/v2.0/2026/rankings/PASCAL_EVT", exchange -> {
            byte[] bytes = pascalRankings.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        String pascalAwards = "{\"Awards\":[{\"Name\":\"Inspire Award\",\"Series\":1,\"TeamNumber\":27570}]}";
        mockServer.createContext("/v2.0/2026/awards/PASCAL_EVT", exchange -> {
            byte[] bytes = pascalAwards.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        String pascalAlliances = "{\"Alliances\":[{\"Number\":1,\"Captain\":27570,\"Round1\":11115}]}";
        mockServer.createContext("/v2.0/2026/alliances/PASCAL_EVT", exchange -> {
            byte[] bytes = pascalAlliances.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        JsonArray ranks = client.fetchNormalizedRankings(2026, "PASCAL_EVT");
        assertThat(ranks).hasSize(1);
        assertThat(ranks.get(0).getAsJsonObject().get("teamNumber").getAsInt()).isEqualTo(27570);
        assertThat(ranks.get(0).getAsJsonObject().get("rank").getAsInt()).isEqualTo(1);
        assertThat(ranks.get(0).getAsJsonObject().get("sortOrder1").getAsDouble()).isEqualTo(140.0);

        JsonArray awards = client.fetchAwards(2026, "PASCAL_EVT");
        assertThat(awards).hasSize(1);
        assertThat(awards.get(0).getAsJsonObject().get("teamNumber").getAsInt()).isEqualTo(27570);
        assertThat(awards.get(0).getAsJsonObject().get("name").getAsString()).isEqualTo("Inspire Award");

        JsonArray alliances = client.fetchAlliances(2026, "PASCAL_EVT");
        assertThat(alliances).hasSize(1);
        assertThat(alliances.get(0).getAsJsonObject().get("captain").getAsInt()).isEqualTo(27570);
    }

    @Test
    void testLiveFtcApiV2NestedAllianceTeamObjectsAndOfficialSlots() throws Exception {
        String rankingsJson = "{\"rankings\":[" +
                "{\"rank\":1,\"teamNumber\":23400,\"sortOrder1\":160.0,\"sortOrder2\":80.0}," +
                "{\"rank\":2,\"teamNumber\":11115,\"sortOrder1\":140.0,\"sortOrder2\":70.0}," +
                "{\"rank\":3,\"teamNumber\":8417,\"sortOrder1\":130.0,\"sortOrder2\":60.0}," +
                "{\"rank\":4,\"teamNumber\":18457,\"sortOrder1\":120.0,\"sortOrder2\":50.0}," +
                "{\"rank\":5,\"teamNumber\":11260,\"sortOrder1\":110.0,\"sortOrder2\":40.0}," +
                "{\"rank\":6,\"teamNumber\":8644,\"sortOrder1\":100.0,\"sortOrder2\":30.0}" +
                "]}";
        mockServer.createContext("/v2.0/2025/rankings/AUADQ", exchange -> {
            byte[] bytes = rankingsJson.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        String alliancesJson = "{\"alliances\":[" +
                "{\"number\":1,\"name\":\"Alliance 1\"," +
                "\"captain\":{\"teamNumber\":23400,\"displayTeamNumber\":\"23400\",\"teamName\":\"UFORCE \"}," +
                "\"round1\":{\"teamNumber\":11115,\"displayTeamNumber\":\"11115\",\"teamName\":\"Gluten Free\"}," +
                "\"round2\":null,\"round3\":null,\"backup\":null}," +
                "{\"number\":2,\"name\":\"Alliance 2\"," +
                "\"captain\":{\"teamNumber\":8417,\"displayTeamNumber\":\"8417\",\"teamName\":\"Team 8417\"}," +
                "\"round1\":{\"teamNumber\":18457,\"displayTeamNumber\":\"18457\",\"teamName\":\"Team 18457\"}," +
                "\"round2\":null,\"round3\":null,\"backup\":null}" +
                "],\"count\":2}";
        mockServer.createContext("/v2.0/2025/alliances/AUADQ", exchange -> {
            byte[] bytes = alliancesJson.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        String awardsJson = "{\"awards\":[" +
                "{\"awardId\":10,\"name\":\"Sustain Award\",\"series\":1,\"teamNumber\":11260}," +
                "{\"awardId\":11,\"name\":\"Reach Award\",\"series\":2,\"teamNumber\":8644}" +
                "]}";
        mockServer.createContext("/v2.0/2025/awards/AUADQ", exchange -> {
            byte[] bytes = awardsJson.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        String matchesJson = "{\"matches\":[]}";
        mockServer.createContext("/v2.0/2025/matches/AUADQ", exchange -> {
            byte[] bytes = matchesJson.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        String officialAdvancementJson = "{\"advancesTo\":\"AU Regional\",\"slots\":5,\"fcmpReserved\":0,\"advancement\":[]}";
        mockServer.createContext("/v2.0/2025/advancement/AUADQ", exchange -> {
            byte[] bytes = officialAdvancementJson.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        JsonArray alliances = client.fetchAlliances(2025, "AUADQ");
        assertThat(alliances).hasSize(2);
        assertThat(alliances.get(0).getAsJsonObject().get("captain").getAsInt()).isEqualTo(23400);
        assertThat(alliances.get(0).getAsJsonObject().get("round1").getAsInt()).isEqualTo(11115);

        JsonArray adv = client.fetchAdvancement(2025, "AUADQ");
        assertThat(adv).hasSize(6);
        assertThat(adv.get(0).getAsJsonObject().get("teamNumber").getAsInt()).isEqualTo(23400);
        assertThat(adv.get(0).getAsJsonObject().get("alliancePoints").getAsInt()).isEqualTo(20);
        // Official /advancement/AUADQ reports slots=5 -> rank 5 is ADVANCING and rank 6 is BUBBLE
        assertThat(adv.get(4).getAsJsonObject().get("advancementStatus").getAsString()).isEqualTo("ADVANCING");
        assertThat(adv.get(5).getAsJsonObject().get("advancementStatus").getAsString()).isEqualTo("BUBBLE");

        int sustainPts = -1;
        int reachPts = -1;
        for (int i = 0; i < adv.size(); i++) {
            JsonObject row = adv.get(i).getAsJsonObject();
            if (row.get("teamNumber").getAsInt() == 11260) sustainPts = row.get("awardPoints").getAsInt();
            if (row.get("teamNumber").getAsInt() == 8644) reachPts = row.get("awardPoints").getAsInt();
        }
        assertThat(sustainPts).isEqualTo(12);
        assertThat(reachPts).isEqualTo(6);
    }

    @Test
    void testFetchNormalizedMatchesPreservesSeriesAndDescription() throws Exception {
        String playoffMatchesJson = "{\"matches\":[" +
                "{\"matchNumber\":1,\"tournamentLevel\":\"PLAYOFF\",\"series\":3,\"description\":\"Finals 1\"," +
                "\"scoreRedFinal\":150,\"scoreBlueFinal\":120,\"teams\":[]}" +
                "]}";
        mockServer.createContext("/v2.0/2026/matches/PLAYOFF_EVT", exchange -> {
            byte[] bytes = playoffMatchesJson.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        JsonArray matches = client.fetchNormalizedMatches(2026, "PLAYOFF_EVT", "playoff");
        assertThat(matches).hasSize(1);
        JsonObject m = matches.get(0).getAsJsonObject();
        assertThat(m.get("series").getAsInt()).isEqualTo(3);
        assertThat(m.get("description").getAsString()).isEqualTo("Finals 1");
    }

    @Test
    void testDualChannelHybridScheduleNormalizesLevelsFiltersPracticeAndPreservesOnField() throws Exception {
        String qualHybrid = """
            {
              "schedule": [
                {
                  "matchNumber": 1,
                  "tournamentLevel": "PRACTICE",
                  "description": "Practice 1",
                  "series": 0,
                  "teams": [
                    {"teamNumber": 1001, "station": "Red1", "onField": true},
                    {"teamNumber": 1002, "station": "Red2", "onField": true},
                    {"teamNumber": 1003, "station": "Blue1", "onField": true},
                    {"teamNumber": 1004, "station": "Blue2", "onField": true}
                  ]
                },
                {
                  "matchNumber": 1,
                  "tournamentLevel": "QUALIFICATION",
                  "description": "Qualification 1",
                  "series": 0,
                  "scoreRedFinal": null,
                  "scoreBlueFinal": null,
                  "teams": [
                    {"teamNumber": 27570, "station": "Red1", "onField": true},
                    {"teamNumber": 11115, "station": "Red2", "onField": true},
                    {"teamNumber": 8417, "station": "Blue1", "onField": true},
                    {"teamNumber": 18457, "station": "Blue2", "onField": true}
                  ]
                }
              ]
            }
            """;
        String playoffHybrid = """
            {
              "schedule": [
                {
                  "matchNumber": 1,
                  "tournamentLevel": "FINAL",
                  "description": "Finals Match 1",
                  "series": 14,
                  "scoreRedFinal": 180,
                  "scoreRedFoul": 10,
                  "scoreBlueFinal": 160,
                  "scoreBlueFoul": 5,
                  "teams": [
                    {"teamNumber": 8644, "station": "Blue2", "onField": true},
                    {"teamNumber": 11115, "station": "Red3", "onField": true},
                    {"teamNumber": 9999, "station": "Red2", "onField": false},
                    {"teamNumber": 27570, "station": "Red1", "onField": true},
                    {"teamNumber": 8417, "station": "Blue1", "onField": true},
                    {"teamNumber": 18457, "station": "Blue3", "onField": false}
                  ]
                },
                {
                  "matchNumber": 1,
                  "tournamentLevel": "SEMIFINAL",
                  "description": "Upper Bracket Round 1 Match 1",
                  "series": 1,
                  "scoreRedFinal": 140,
                  "scoreRedFoul": 0,
                  "scoreBlueFinal": 130,
                  "scoreBlueFoul": 0,
                  "teams": [
                    {"teamNumber": 27570, "station": "Red1", "onField": true},
                    {"teamNumber": 11115, "station": "Red2", "onField": true},
                    {"teamNumber": 8417, "station": "Blue1", "onField": true},
                    {"teamNumber": 18457, "station": "Blue2", "onField": true}
                  ]
                }
              ]
            }
            """;

        mockServer.createContext("/v2.0/2026/schedule/HYBRID_EVT/qual/hybrid", exchange -> {
            byte[] bytes = qualHybrid.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        mockServer.createContext("/v2.0/2026/schedule/HYBRID_EVT/playoff/hybrid", exchange -> {
            byte[] bytes = playoffHybrid.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        JsonArray matches = client.fetchNormalizedMatches(2026, "HYBRID_EVT", null);

        // PRACTICE skipped; sorted QUALIFICATION -> PLAYOFF, series ASC (1 before 14)
        assertThat(matches).hasSize(3);

        JsonObject q1 = matches.get(0).getAsJsonObject();
        assertThat(q1.get("tournamentLevel").getAsString()).isEqualTo("QUALIFICATION");
        assertThat(q1.get("matchNum").getAsInt()).isEqualTo(1);
        assertThat(q1.get("series").getAsInt()).isEqualTo(0);
        assertThat(q1.get("scores").isJsonNull()).isTrue(); // unplayed hybrid match preserves null

        JsonObject pSemi = matches.get(1).getAsJsonObject();
        assertThat(pSemi.get("tournamentLevel").getAsString()).isEqualTo("PLAYOFF");
        assertThat(pSemi.get("rawTournamentLevel").getAsString()).isEqualTo("SEMIFINAL");
        assertThat(pSemi.get("series").getAsInt()).isEqualTo(1);

        JsonObject pFinal = matches.get(2).getAsJsonObject();
        assertThat(pFinal.get("tournamentLevel").getAsString()).isEqualTo("PLAYOFF");
        assertThat(pFinal.get("rawTournamentLevel").getAsString()).isEqualTo("FINAL");
        assertThat(pFinal.get("series").getAsInt()).isEqualTo(14);
        JsonArray finalTeams = pFinal.getAsJsonArray("teams");
        assertThat(finalTeams).hasSize(6);
        // Teams deterministically ordered Red1, Red2, Red3, Blue1, Blue2, Blue3 with onField preserved
        assertThat(finalTeams.get(0).getAsJsonObject().get("station").getAsString()).isEqualTo("Red1");
        assertThat(finalTeams.get(1).getAsJsonObject().get("station").getAsString()).isEqualTo("Red2");
        assertThat(finalTeams.get(1).getAsJsonObject().get("onField").getAsBoolean()).isFalse();
        assertThat(finalTeams.get(2).getAsJsonObject().get("station").getAsString()).isEqualTo("Red3");
        assertThat(finalTeams.get(2).getAsJsonObject().get("onField").getAsBoolean()).isTrue();
    }

    @Test
    void testFetchNormalizedMatchesFallsBackToPlayoffMatchesWhenQualHybridPresentAndPlayoffHybridEmpty() throws Exception {
        String qualHybrid = """
            {
              "schedule": [
                {
                  "matchNumber": 1,
                  "tournamentLevel": "QUALIFICATION",
                  "series": 0,
                  "scoreRedFinal": 110,
                  "scoreBlueFinal": 95,
                  "teams": [
                    {"teamNumber": 101, "station": "Red1", "onField": true},
                    {"teamNumber": 102, "station": "Red2", "onField": true},
                    {"teamNumber": 201, "station": "Blue1", "onField": true},
                    {"teamNumber": 202, "station": "Blue2", "onField": true}
                  ]
                }
              ]
            }
            """;
        String playoffMatchesJson = """
            {
              "matches": [
                {
                  "matchNumber": 1,
                  "tournamentLevel": "PLAYOFF",
                  "description": "Upper Bracket Round 1 Match 1",
                  "series": 1,
                  "scoreRedFinal": 175,
                  "scoreRedFoul": 0,
                  "scoreBlueFinal": 140,
                  "scoreBlueFoul": 0,
                  "teams": [
                    {"teamNumber": 101, "station": "Red1", "onField": true},
                    {"teamNumber": 102, "station": "Red2", "onField": true},
                    {"teamNumber": 401, "station": "Blue1", "onField": true},
                    {"teamNumber": 402, "station": "Blue2", "onField": true}
                  ]
                }
              ]
            }
            """;

        mockServer.createContext("/v2.0/2026/schedule/Q_AND_PM/qual/hybrid", exchange -> {
            byte[] bytes = qualHybrid.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        mockServer.createContext("/v2.0/2026/schedule/Q_AND_PM/playoff/hybrid", exchange -> {
            byte[] bytes = "{\"schedule\":[]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        mockServer.createContext("/v2.0/2026/matches/Q_AND_PM", exchange -> {
            String query = exchange.getRequestURI().getQuery();
            String body = (query != null && query.contains("tournamentLevel=playoff"))
                    ? playoffMatchesJson
                    : "{\"matches\":[]}";
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        JsonArray matches = client.fetchNormalizedMatches(2026, "Q_AND_PM", null);

        assertThat(matches).hasSize(2);
        assertThat(matches.get(0).getAsJsonObject().get("tournamentLevel").getAsString()).isEqualTo("QUALIFICATION");
        JsonObject p1 = matches.get(1).getAsJsonObject();
        assertThat(p1.get("tournamentLevel").getAsString()).isEqualTo("PLAYOFF");
        assertThat(p1.getAsJsonObject("scores").getAsJsonObject("red").get("finalScore").getAsInt()).isEqualTo(175);
    }

    @Test
    void testFetchNormalizedMatchesFallsBackWhenPlayoffHybridHasUnscoredEntries() throws Exception {
        String unscoredHybrid = """
            {
              "schedule": [
                {
                  "matchNumber": 1,
                  "tournamentLevel": "PLAYOFF",
                  "description": "Upper Bracket Round 1 Match 1",
                  "series": 1,
                  "teams": [
                    {"teamNumber": 101, "station": "Red1", "onField": true},
                    {"teamNumber": 102, "station": "Red2", "onField": true},
                    {"teamNumber": 401, "station": "Blue1", "onField": true},
                    {"teamNumber": 402, "station": "Blue2", "onField": true}
                  ]
                }
              ]
            }
            """;
        String scoredMatches = """
            {
              "matches": [
                {
                  "matchNumber": 1,
                  "tournamentLevel": "PLAYOFF",
                  "description": "Upper Bracket Round 1 Match 1",
                  "series": 1,
                  "scoreRedFinal": 162,
                  "scoreRedFoul": 0,
                  "scoreBlueFinal": 118,
                  "scoreBlueFoul": 0,
                  "teams": [
                    {"teamNumber": 101, "station": "Red1", "onField": true},
                    {"teamNumber": 102, "station": "Red2", "onField": true},
                    {"teamNumber": 401, "station": "Blue1", "onField": true},
                    {"teamNumber": 402, "station": "Blue2", "onField": true}
                  ]
                }
              ]
            }
            """;

        mockServer.createContext("/v2.0/2026/schedule/UNSCORED_HYB/playoff/hybrid", exchange -> {
            byte[] bytes = unscoredHybrid.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        mockServer.createContext("/v2.0/2026/matches/UNSCORED_HYB", exchange -> {
            byte[] bytes = scoredMatches.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        JsonArray matches = client.fetchNormalizedMatches(2026, "UNSCORED_HYB", "playoff");

        assertThat(matches).hasSize(1);
        JsonObject m1 = matches.get(0).getAsJsonObject();
        assertThat(m1.getAsJsonObject("scores").getAsJsonObject("red").get("finalScore").getAsInt()).isEqualTo(162);
        assertThat(m1.getAsJsonObject("scores").getAsJsonObject("blue").get("finalScore").getAsInt()).isEqualTo(118);
    }

    @Test
    void testCacheSizeCapAndStaleEviction() {
        AtomicLong nowMillis = new AtomicLong(1_000_000L);
        Clock fixedClock = new Clock() {
            @Override public ZoneId getZone() { return ZoneOffset.UTC; }
            @Override public Clock withZone(ZoneId zone) { return this; }
            @Override public Instant instant() { return Instant.ofEpochMilli(nowMillis.get()); }
        };
        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "u", "t", 45_000L, fixedClock);

        for (int i = 0; i < 150; i++) {
            nowMillis.addAndGet(10L);
            client.putCacheEntry("/v2.0/2026/matches/EVT_" + i,
                    new FtcApiClient.CacheEntry(fixedClock, 45_000L, null, null, new JsonObject()));
        }
        assertThat(client.getCacheSize()).isLessThanOrEqualTo(128);

        // Advance past stale cutoff (max(45_000 * 10, 300_000) = 450_000ms + 45_000ms) -> old entries pruned on next insert
        nowMillis.addAndGet(600_000L);
        client.putCacheEntry("/v2.0/2026/matches/FRESH",
                new FtcApiClient.CacheEntry(fixedClock, 45_000L, null, null, new JsonObject()));
        assertThat(client.getCacheSize()).isEqualTo(1);
    }

    @Test
    void testFetchNormalizedMatchesPreservesBothStartTimeAndActualStartTime() throws Exception {
        String qualHybrid = """
            {
              "schedule": [
                {
                  "matchNumber": 1,
                  "tournamentLevel": "QUALIFICATION",
                  "series": 0,
                  "startTime": "2026-12-02T09:00:00Z",
                  "actualStartTime": "2026-12-02T09:08:00Z",
                  "scoreRedFinal": 110,
                  "scoreRedFoul": 0,
                  "scoreBlueFinal": 90,
                  "scoreBlueFoul": 0,
                  "teams": [
                    {"teamNumber": 27570, "station": "Red1", "onField": true},
                    {"teamNumber": 1001, "station": "Blue1", "onField": true}
                  ]
                },
                {
                  "matchNumber": 2,
                  "tournamentLevel": "QUALIFICATION",
                  "series": 0,
                  "startTime": "2026-12-02T09:06:00Z",
                  "teams": [
                    {"teamNumber": 27570, "station": "Red1", "onField": true},
                    {"teamNumber": 1002, "station": "Blue1", "onField": true}
                  ]
                }
              ]
            }
            """;

        mockServer.createContext("/v2.0/2026/schedule/TIMING_EVT/qual/hybrid", exchange -> {
            byte[] bytes = qualHybrid.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        JsonArray matches = client.fetchNormalizedMatches(2026, "TIMING_EVT", "qual");

        assertThat(matches).hasSize(2);
        JsonObject m1 = matches.get(0).getAsJsonObject();
        assertThat(m1.get("startTime").getAsString()).isEqualTo("2026-12-02T09:00:00Z");
        assertThat(m1.get("actualStartTime").getAsString()).isEqualTo("2026-12-02T09:08:00Z");

        JsonObject m2 = matches.get(1).getAsJsonObject();
        assertThat(m2.get("startTime").getAsString()).isEqualTo("2026-12-02T09:06:00Z");
        assertThat(m2.has("actualStartTime")).isFalse();
    }

    @Test
    void testNonAdvancingEventsReturnEmptyAdvancementWhileRegionalStillComputes() throws Exception {
        String emptyJson = "{\"matches\":[],\"schedule\":[],\"rankings\":[],\"alliances\":[],\"awards\":[]}";
        String rankingsTwoTeams = "{\"rankings\":[{\"rank\":1,\"teamNumber\":1001},{\"rank\":2,\"teamNumber\":1002}]}";

        for (String code : new String[]{"SLOTS_ZERO", "SCRIM_EVT", "WORLDS_EVT", "REG_EVT"}) {
            mockServer.createContext("/v2.0/2026/rankings/" + code, ex -> {
                byte[] b = rankingsTwoTeams.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/alliances/" + code, ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/awards/" + code, ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/schedule/" + code + "/qual/hybrid", ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/schedule/" + code + "/playoff/hybrid", ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/matches/" + code, ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
        }

        // Case 1: Explicit slots=0 with null advancesTo and empty advancement array
        mockServer.createContext("/v2.0/2026/advancement/SLOTS_ZERO", ex -> {
            byte[] b = "{\"advancesTo\":null,\"slots\":0,\"fcmpReserved\":0,\"advancement\":[]}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        });

        // Case 2..4: Missing official advancement (404) resolved via /events?eventCode=...
        mockServer.createContext("/v2.0/2026/advancement/SCRIM_EVT", ex -> {
            ex.sendResponseHeaders(404, -1);
            ex.close();
        });
        mockServer.createContext("/v2.0/2026/advancement/WORLDS_EVT", ex -> {
            ex.sendResponseHeaders(404, -1);
            ex.close();
        });
        mockServer.createContext("/v2.0/2026/advancement/REG_EVT", ex -> {
            ex.sendResponseHeaders(404, -1);
            ex.close();
        });
        mockServer.createContext("/v2.0/2026/events", ex -> {
            String query = ex.getRequestURI().getQuery();
            String body = "{\"events\":[]}";
            if ("eventCode=SCRIM_EVT".equals(query)) {
                body = "{\"events\":[{\"code\":\"SCRIM_EVT\",\"type\":\"0\",\"typeName\":\"Scrimmage\"}]}";
            } else if ("eventCode=WORLDS_EVT".equals(query)) {
                body = "{\"events\":[{\"code\":\"WORLDS_EVT\",\"type\":\"6\",\"typeName\":\"FIRST Championship\"}]}";
            } else if ("eventCode=REG_EVT".equals(query)) {
                body = "{\"events\":[{\"code\":\"REG_EVT\",\"type\":\"4\",\"typeName\":\"Regional Championship\"}]}";
            }
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");
        assertThat(client.fetchOfficialAdvancementSlots(2026, "SLOTS_ZERO")).isZero();
        assertThat(client.fetchAdvancement(2026, "SLOTS_ZERO")).isEmpty();
        assertThat(client.fetchAdvancement(2026, "SCRIM_EVT")).isEmpty();
        assertThat(client.fetchAdvancement(2026, "WORLDS_EVT")).isEmpty();
        assertThat(client.fetchAdvancement(2026, "REG_EVT")).hasSize(2);
    }

    @Test
    void testUnstartedQualifierUsesSiblingApiSlotsAndMergesPreQualifiedTeamsAndRegionalUsesTotalSlots() throws Exception {
        String emptyJson = "{\"matches\":[],\"schedule\":[],\"alliances\":[],\"awards\":[]}";
        String cnguqRankings = """
            {"rankings":[
              {"rank":1,"teamNumber":1001,"matchesPlayed":0,"sortOrder1":0},
              {"rank":2,"teamNumber":1002,"matchesPlayed":0,"sortOrder1":0},
              {"rank":3,"teamNumber":1003,"matchesPlayed":0,"sortOrder1":0},
              {"rank":4,"teamNumber":1004,"matchesPlayed":0,"sortOrder1":0},
              {"rank":5,"teamNumber":1005,"matchesPlayed":0,"sortOrder1":0},
              {"rank":6,"teamNumber":1006,"matchesPlayed":0,"sortOrder1":0},
              {"rank":7,"teamNumber":1007,"matchesPlayed":0,"sortOrder1":0},
              {"rank":8,"teamNumber":1008,"matchesPlayed":0,"sortOrder1":0}
            ]}
            """;
        for (String code : new String[]{"CNGUQ_SIM", "CNCMP_SIM"}) {
            mockServer.createContext("/v2.0/2026/rankings/" + code, ex -> {
                byte[] b = cnguqRankings.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/alliances/" + code, ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/awards/" + code, ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/schedule/" + code + "/qual/hybrid", ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/schedule/" + code + "/playoff/hybrid", ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
            mockServer.createContext("/v2.0/2026/matches/" + code, ex -> {
                byte[] b = emptyJson.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json");
                ex.sendResponseHeaders(200, b.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            });
        }

        mockServer.createContext("/v2.0/2026/advancement/CNGUQ_SIM", ex -> {
            byte[] b = "{\"advancesTo\":\"CNCMP_TARGET\",\"slots\":0,\"fcmpReserved\":0,\"advancement\":null}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        });
        mockServer.createContext("/v2.0/2026/advancement/CNCMP_TARGET/source", ex -> {
            String src = """
                [
                  {"advancedFrom":"CNSHQ1","slots":4,"advancement":[
                    {"team":1002,"slot":1,"criteria":"Points","declined":false,"status":"FIRST"}
                  ]},
                  {"advancedFrom":"CNHAQ1","slots":4,"advancement":[
                    {"team":1003,"slot":1,"criteria":"Points","declined":false,"status":"FIRST"}
                  ]},
                  {"advancedFrom":"CNGUQ_SIM","slots":0,"advancement":null}
                ]
                """;
            byte[] b = src.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        });
        mockServer.createContext("/v2.0/2026/advancement/CNCMP_SIM", ex -> {
            byte[] b = "{\"advancesTo\":\"FIRST Championship & Premier Events\",\"slots\":0,\"fcmpReserved\":0,\"advancement\":null}".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        });
        mockServer.createContext("/v2.0/2026/advancement", ex -> {
            byte[] b = "[{\"rcmpEventCode\":\"CNCMP_SIM\",\"regionCode\":\"CN\",\"totalSlots\":6,\"fcmpReserved\":2}]".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        });

        FtcApiClient client = new FtcApiClient("http://127.0.0.1:" + mockPort, "testuser", "testtoken");

        // 1. Unstarted qualifier: sibling API gives 4 slots, teams 1002 & 1003 marked ALREADY_ADVANCING -> effective roll-down to ranks 5 & 6
        assertThat(client.fetchOfficialAdvancementSlots(2026, "CNGUQ_SIM")).isEqualTo(4);
        JsonArray adv = client.fetchAdvancement(2026, "CNGUQ_SIM");
        assertThat(adv).hasSize(8);
        assertThat(adv.get(0).getAsJsonObject().get("totalAdvancementPoints").getAsInt()).isZero();
        assertThat(adv.get(0).getAsJsonObject().get("advancementSlots").getAsInt()).isEqualTo(4);
        assertThat(adv.get(0).getAsJsonObject().get("advancementSlotsSource").getAsString()).isEqualTo("SIBLING_API");
        assertThat(adv.get(1).getAsJsonObject().get("advancementStatus").getAsString()).isEqualTo("ALREADY_ADVANCING");
        assertThat(adv.get(1).getAsJsonObject().get("advancementCriteria").getAsString()).contains("CNSHQ1");
        assertThat(adv.get(2).getAsJsonObject().get("advancementStatus").getAsString()).isEqualTo("ALREADY_ADVANCING");
        assertThat(adv.get(2).getAsJsonObject().get("advancementCriteria").getAsString()).contains("CNHAQ1");
        assertThat(adv.get(4).getAsJsonObject().get("advancementStatus").getAsString()).isEqualTo("ADVANCING");
        assertThat(adv.get(4).getAsJsonObject().get("rolledDown").getAsBoolean()).isTrue();
        assertThat(adv.get(5).getAsJsonObject().get("advancementStatus").getAsString()).isEqualTo("ADVANCING");
        assertThat(adv.get(5).getAsJsonObject().get("rolledDown").getAsBoolean()).isTrue();
        assertThat(adv.get(6).getAsJsonObject().get("advancementStatus").getAsString()).isEqualTo("BUBBLE");

        // 2. Regional Championship: reads totalSlots=6 directly from /v2.0/2026/advancement with source=OFFICIAL
        assertThat(client.fetchOfficialAdvancementSlots(2026, "CNCMP_SIM")).isEqualTo(6);
        JsonArray regAdv = client.fetchAdvancement(2026, "CNCMP_SIM");
        assertThat(regAdv).hasSize(8);
        assertThat(regAdv.get(0).getAsJsonObject().get("advancementSlots").getAsInt()).isEqualTo(6);
        assertThat(regAdv.get(0).getAsJsonObject().get("advancementSlotsSource").getAsString()).isEqualTo("OFFICIAL");
    }
}
