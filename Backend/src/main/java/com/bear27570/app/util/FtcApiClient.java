package com.bear27570.app.util;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * FTC 官方 API 客户端 (v2.0)
 * 提供 Basic Auth 鉴权、内存 TTL 缓存与 304 协商缓存保护，并将官方数据格式归一化为应用内部模型。
 */
public class FtcApiClient {

    private static final String DEFAULT_BASE_URL = "https://ftc-api.firstinspires.org";
    private static final String DEFAULT_USER = "bear27570";
    private static final String DEFAULT_TOKEN = "BC8EEC78-7003-4890-871E-D1736F0F3F95";
    private static final long CACHE_TTL_MS = 45_000L; // 45 秒内存缓存，避免赛场高频轮询触发速率限制
    private static final int MAX_CACHE_ENTRIES = 128;
    private static final long STALE_EVICT_MULTIPLIER = 10L;

    private final String baseUrl;
    private final String basicAuthHeader;
    private final HttpClient httpClient;
    private final long cacheTtlMs;
    private final Clock clock;
    private final Gson gson = new Gson();

    static class CacheEntry {
        final long expiresAt;
        final String lastModified;
        final String etag;
        final JsonElement data;
        private final Clock clock;

        CacheEntry(Clock clock, long ttlMs, String lastModified, String etag, JsonElement data) {
            this.clock = clock;
            this.expiresAt = clock.millis() + ttlMs;
            this.lastModified = lastModified;
            this.etag = etag;
            this.data = data;
        }

        boolean isExpired() {
            return clock.millis() > expiresAt;
        }
    }

    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();

    public FtcApiClient() {
        this(resolveBaseUrl(), resolveUser(), resolveToken());
    }

    public FtcApiClient(String baseUrl, String user, String token) {
        this(baseUrl, user, token, CACHE_TTL_MS, Clock.systemUTC());
    }

    FtcApiClient(String baseUrl, String user, String token, long cacheTtlMs, Clock clock) {
        this.baseUrl = (baseUrl != null && !baseUrl.isBlank()) ? baseUrl.replaceAll("/+$", "") : DEFAULT_BASE_URL;
        String resolvedUser = (user != null && !user.isBlank()) ? user : DEFAULT_USER;
        String resolvedToken = (token != null && !token.isBlank()) ? token : DEFAULT_TOKEN;
        String userToken = resolvedUser + ":" + resolvedToken;
        this.basicAuthHeader = "Basic " + Base64.getEncoder().encodeToString(userToken.getBytes(StandardCharsets.UTF_8));
        this.cacheTtlMs = cacheTtlMs;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.httpClient = HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.ALWAYS)
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    private static String resolveBaseUrl() {
        String env = System.getenv("FTC_API_BASE_URL");
        if (env != null && !env.isBlank()) return env;
        return System.getProperty("ftc.api.base.url", DEFAULT_BASE_URL);
    }

    private static String resolveUser() {
        String env = System.getenv("FTC_API_USER");
        if (env != null && !env.isBlank()) return env;
        return System.getProperty("ftc.api.user", DEFAULT_USER);
    }

    private static String resolveToken() {
        String env = System.getenv("FTC_API_TOKEN");
        if (env != null && !env.isBlank()) return env;
        return System.getProperty("ftc.api.token", DEFAULT_TOKEN);
    }

    /**
     * 获取指定赛季与赛事代码的比赛列表与成绩，并转换为规整的 OfficialMatch 列表。
     * 优先采用双通道 /schedule/{eventCode}/qual/hybrid 与 /schedule/{eventCode}/playoff/hybrid
     * （同时包含未开赛与已完赛场次、station/onField 与 series/description 元数据），
     * 若混合赛程接口未就绪或返回空，则回退至 /matches/{eventCode}。
     *
     * @param season          FTC 赛季年份 (如 2025, 2026)
     * @param eventCode       赛事代码 (如 CNCMPLB, AUCMP)
     * @param tournamentLevel 可选赛程级别 (如 qual, qualification, playoff)
     * @return 归一化后的比赛列表 JsonArray
     */
    public JsonArray fetchNormalizedMatches(int season, String eventCode, String tournamentLevel) throws Exception {
        List<JsonObject> collected = new ArrayList<>();

        if (tournamentLevel != null && !tournamentLevel.isBlank()) {
            boolean isPlayoff = isPlayoffInput(tournamentLevel);
            String apiLevel = isPlayoff ? "playoff" : "qual";
            String forcedLevel = isPlayoff ? "PLAYOFF" : "QUALIFICATION";

            String hybridPath = "/v2.0/" + season + "/schedule/" + eventCode + "/" + apiLevel + "/hybrid";
            JsonObject hybridObj = fetchJsonWithCache(hybridPath);
            collectNormalizedArray(hybridObj, "schedule", forcedLevel, collected);

            boolean anyHasScores = collected.stream().anyMatch(FtcApiClient::hasScoreObject);
            if (collected.isEmpty() || !anyHasScores) {
                String matchesPath = "/v2.0/" + season + "/matches/" + eventCode + "?tournamentLevel=" + apiLevel;
                JsonObject matchesObj = fetchJsonWithCache(matchesPath);
                collectNormalizedArray(matchesObj, "matches", forcedLevel, collected);
            }
        } else {
            String qualHybridPath = "/v2.0/" + season + "/schedule/" + eventCode + "/qual/hybrid";
            JsonObject qualHybridObj = fetchJsonWithCache(qualHybridPath);
            collectNormalizedArray(qualHybridObj, "schedule", "QUALIFICATION", collected);

            int playoffStartIdx = collected.size();
            String playoffHybridPath = "/v2.0/" + season + "/schedule/" + eventCode + "/playoff/hybrid";
            JsonObject playoffHybridObj = fetchJsonWithCache(playoffHybridPath);
            collectNormalizedArray(playoffHybridObj, "schedule", "PLAYOFF", collected);

            boolean playoffHasScores = collected.subList(playoffStartIdx, collected.size())
                    .stream()
                    .anyMatch(FtcApiClient::hasScoreObject);

            if (collected.isEmpty()) {
                String matchesPath = "/v2.0/" + season + "/matches/" + eventCode;
                JsonObject matchesObj = fetchJsonWithCache(matchesPath);
                collectNormalizedArray(matchesObj, "matches", null, collected);
            } else if (collected.size() == playoffStartIdx || !playoffHasScores) {
                String playoffMatchesPath = "/v2.0/" + season + "/matches/" + eventCode + "?tournamentLevel=playoff";
                JsonObject playoffMatchesObj = fetchJsonWithCache(playoffMatchesPath);
                collectNormalizedArray(playoffMatchesObj, "matches", "PLAYOFF", collected);
            }
        }

        // 去重：以 (tournamentLevel, series, matchNum) 为复合键，优先保留已出分场次
        Map<String, JsonObject> deduped = new LinkedHashMap<>();
        for (JsonObject matchObj : collected) {
            String lvl = getStrCI(matchObj, "QUALIFICATION", "tournamentLevel");
            int series = getIntCI(matchObj, 0, "series");
            int matchNum = getIntCI(matchObj, 0, "matchNum");
            String key = lvl + "|" + series + "|" + matchNum;
            JsonObject existing = deduped.get(key);
            if (existing == null || (!hasScoreObject(existing) && hasScoreObject(matchObj))) {
                deduped.put(key, matchObj);
            }
        }

        List<JsonObject> sorted = new ArrayList<>(deduped.values());
        sorted.sort((a, b) -> {
            int ordA = tournamentLevelOrder(getStrCI(a, "QUALIFICATION", "tournamentLevel"));
            int ordB = tournamentLevelOrder(getStrCI(b, "QUALIFICATION", "tournamentLevel"));
            if (ordA != ordB) return Integer.compare(ordA, ordB);
            int serA = getIntCI(a, 0, "series");
            int serB = getIntCI(b, 0, "series");
            if (serA != serB) return Integer.compare(serA, serB);
            return Integer.compare(getIntCI(a, 0, "matchNum"), getIntCI(b, 0, "matchNum"));
        });

        JsonArray normalizedMatches = new JsonArray();
        for (JsonObject item : sorted) {
            normalizedMatches.add(item);
        }
        return normalizedMatches;
    }

    private static void collectNormalizedArray(
            JsonObject container,
            String arrayKey,
            String forcedCanonicalLevel,
            List<JsonObject> out
    ) {
        if (container == null) return;
        String altKey = Character.toUpperCase(arrayKey.charAt(0)) + arrayKey.substring(1);
        JsonArray rawArr = null;
        if (container.has(arrayKey) && !container.get(arrayKey).isJsonNull() && container.get(arrayKey).isJsonArray()) {
            rawArr = container.getAsJsonArray(arrayKey);
        } else if (container.has(altKey) && !container.get(altKey).isJsonNull() && container.get(altKey).isJsonArray()) {
            rawArr = container.getAsJsonArray(altKey);
        }
        if (rawArr == null) return;

        for (JsonElement elem : rawArr) {
            if (!elem.isJsonObject()) continue;
            JsonObject normalized = normalizeMatchObject(elem.getAsJsonObject(), forcedCanonicalLevel);
            if (normalized != null) {
                out.add(normalized);
            }
        }
    }

    private static JsonObject normalizeMatchObject(JsonObject m, String forcedCanonicalLevel) {
        String rawLevel = getStrCI(m, forcedCanonicalLevel != null ? forcedCanonicalLevel : "QUALIFICATION",
                "tournamentLevel", "TournamentLevel").toUpperCase(Locale.ROOT);
        if ("PRACTICE".equals(rawLevel)) {
            return null;
        }

        String canonicalLevel;
        if (forcedCanonicalLevel != null) {
            canonicalLevel = forcedCanonicalLevel;
        } else if (isPlayoffToken(rawLevel)) {
            canonicalLevel = "PLAYOFF";
        } else {
            canonicalLevel = "QUALIFICATION";
        }

        int matchNum = getIntCI(m, 0, "matchNumber", "MatchNumber", "matchNum", "MatchNum");
        int rawSeries = getIntCI(m, 0, "series", "Series");
        int series = "PLAYOFF".equals(canonicalLevel) ? Math.max(0, rawSeries) : 0;

        String rawDesc = getStrCI(m, "", "description", "Description");
        String description = rawDesc.isBlank() ? null : (rawDesc.length() <= 120 ? rawDesc : rawDesc.substring(0, 120));
        String startTime = getStrCI(m, "", "startTime", "StartTime", "actualStartTime", "ActualStartTime");
        String actualStartTime = getStrCI(m, "", "actualStartTime", "ActualStartTime");

        JsonObject normMatch = new JsonObject();
        normMatch.addProperty("matchNum", matchNum);
        normMatch.addProperty("tournamentLevel", canonicalLevel);
        normMatch.addProperty("rawTournamentLevel", rawLevel);
        normMatch.addProperty("series", series);
        if (description != null) {
            normMatch.addProperty("description", description);
        }
        if (!startTime.isBlank()) {
            normMatch.addProperty("startTime", startTime);
        }
        if (!actualStartTime.isBlank()) {
            normMatch.addProperty("actualStartTime", actualStartTime);
        }

        Integer scoreRedFinal = getNullableIntCI(m, "scoreRedFinal", "ScoreRedFinal");
        Integer scoreBlueFinal = getNullableIntCI(m, "scoreBlueFinal", "ScoreBlueFinal");
        if (scoreRedFinal != null && scoreBlueFinal != null) {
            int scoreRedFoul = getIntCI(m, 0, "scoreRedFoul", "ScoreRedFoul");
            int scoreBlueFoul = getIntCI(m, 0, "scoreBlueFoul", "ScoreBlueFoul");

            int redTotalNp = Math.max(0, scoreRedFinal - scoreBlueFoul);
            int blueTotalNp = Math.max(0, scoreBlueFinal - scoreRedFoul);

            JsonObject scoresObj = new JsonObject();
            JsonObject redObj = new JsonObject();
            redObj.addProperty("penaltyPointsCommitted", scoreRedFoul);
            redObj.addProperty("totalPointsNp", redTotalNp);
            redObj.addProperty("finalScore", scoreRedFinal);
            Integer tipsRed = getNullableIntCI(m, "totalTipsRed", "TotalTipsRed");
            if (tipsRed != null) {
                redObj.addProperty("totalTips", tipsRed);
            }

            JsonObject blueObj = new JsonObject();
            blueObj.addProperty("penaltyPointsCommitted", scoreBlueFoul);
            blueObj.addProperty("totalPointsNp", blueTotalNp);
            blueObj.addProperty("finalScore", scoreBlueFinal);
            Integer tipsBlue = getNullableIntCI(m, "totalTipsBlue", "TotalTipsBlue");
            if (tipsBlue != null) {
                blueObj.addProperty("totalTips", tipsBlue);
            }

            scoresObj.add("red", redObj);
            scoresObj.add("blue", blueObj);
            normMatch.add("scores", scoresObj);
        } else {
            normMatch.add("scores", JsonNull.INSTANCE);
        }

        List<JsonObject> teamObjs = new ArrayList<>();
        JsonElement teamsEl = m.has("teams") ? m.get("teams") : m.get("Teams");
        if (teamsEl != null && teamsEl.isJsonArray()) {
            for (JsonElement tElem : teamsEl.getAsJsonArray()) {
                if (!tElem.isJsonObject()) continue;
                JsonObject t = tElem.getAsJsonObject();
                int teamNum = getIntCI(t, 0, "teamNumber", "TeamNumber");
                if (teamNum <= 0) continue;

                String station = getStrCI(t, "", "station", "Station");
                String alliance = station.toLowerCase(Locale.ROOT).startsWith("red")
                        ? "Red"
                        : (station.toLowerCase(Locale.ROOT).startsWith("blue") ? "Blue"
                        : getStrCI(t, "Blue", "alliance", "Alliance"));

                JsonObject teamObj = new JsonObject();
                teamObj.addProperty("teamNumber", teamNum);
                teamObj.addProperty("alliance", alliance);
                if (!station.isBlank()) {
                    teamObj.addProperty("station", station);
                }
                Boolean dq = getNullableBoolCI(t, "dq", "Dq");
                if (dq != null) teamObj.addProperty("dq", dq);
                Boolean onField = getNullableBoolCI(t, "onField", "OnField");
                teamObj.addProperty("onField", onField != null ? onField : Boolean.TRUE);
                Boolean surrogate = getNullableBoolCI(t, "surrogate", "Surrogate");
                if (surrogate != null && surrogate) teamObj.addProperty("surrogate", true);
                Boolean noShow = getNullableBoolCI(t, "noShow", "NoShow");
                if (noShow != null && noShow) teamObj.addProperty("noShow", true);
                teamObjs.add(teamObj);
            }
        }

        teamObjs.sort(Comparator.comparingInt(t -> stationSortOrder(getStrCI(t, "", "station"), getStrCI(t, "", "alliance"))));
        JsonArray teamsArr = new JsonArray();
        for (JsonObject t : teamObjs) {
            teamsArr.add(t);
        }
        normMatch.add("teams", teamsArr);

        return normMatch;
    }

    private static boolean isPlayoffInput(String tournamentLevel) {
        String lower = tournamentLevel.trim().toLowerCase(Locale.ROOT);
        return lower.startsWith("play") || lower.startsWith("semi") || lower.startsWith("final") || lower.startsWith("elim");
    }

    private static boolean isPlayoffToken(String upperToken) {
        return "PLAYOFF".equals(upperToken)
                || "SEMIFINAL".equals(upperToken)
                || "FINAL".equals(upperToken)
                || "ELIM".equals(upperToken)
                || "ELIMINATION".equals(upperToken);
    }

    private static int tournamentLevelOrder(String level) {
        if ("QUALIFICATION".equalsIgnoreCase(level)) return 1;
        if ("PLAYOFF".equalsIgnoreCase(level)) return 2;
        return 3;
    }

    private static boolean hasScoreObject(JsonObject m) {
        return m != null && m.has("scores") && !m.get("scores").isJsonNull() && m.get("scores").isJsonObject();
    }

    private static int stationSortOrder(String station, String alliance) {
        String s = station != null ? station.trim().toLowerCase(Locale.ROOT) : "";
        return switch (s) {
            case "red1" -> 1;
            case "red2" -> 2;
            case "red3" -> 3;
            case "blue1" -> 4;
            case "blue2" -> 5;
            case "blue3" -> 6;
            default -> "red".equalsIgnoreCase(alliance) ? 7 : ("blue".equalsIgnoreCase(alliance) ? 8 : 99);
        };
    }

    private static String getStrCI(JsonObject obj, String fallback, String... keys) {
        if (obj == null || keys == null) return fallback;
        for (String key : keys) {
            if (key != null && obj.has(key) && !obj.get(key).isJsonNull() && obj.get(key).isJsonPrimitive()) {
                return obj.get(key).getAsString().trim();
            }
        }
        return fallback;
    }

    private static int getIntCI(JsonObject obj, int fallback, String... keys) {
        Integer v = getNullableIntCI(obj, keys);
        return v != null ? v : fallback;
    }

    private static Integer getNullableIntCI(JsonObject obj, String... keys) {
        if (obj == null || keys == null) return null;
        for (String key : keys) {
            if (key == null || !obj.has(key) || obj.get(key).isJsonNull()) continue;
            JsonElement el = obj.get(key);
            if (!el.isJsonPrimitive()) continue;
            try {
                return el.getAsInt();
            } catch (NumberFormatException ignored) {
                try {
                    return Integer.parseInt(el.getAsString().trim());
                } catch (NumberFormatException ignored2) {
                }
            }
        }
        return null;
    }

    private static Boolean getNullableBoolCI(JsonObject obj, String... keys) {
        if (obj == null || keys == null) return null;
        for (String key : keys) {
            if (key == null || !obj.has(key) || obj.get(key).isJsonNull()) continue;
            JsonElement el = obj.get(key);
            if (!el.isJsonPrimitive()) continue;
            if (el.getAsJsonPrimitive().isBoolean()) return el.getAsBoolean();
            String s = el.getAsString().trim().toLowerCase(Locale.ROOT);
            if ("true".equals(s)) return Boolean.TRUE;
            if ("false".equals(s)) return Boolean.FALSE;
        }
        return null;
    }

    /**
     * 获取详细小分 (Score Breakdown)，预留用于 Auto/TeleOp/Endgame 细分项深度对账
     */
    public JsonObject fetchScoreBreakdown(int season, String eventCode, String tournamentLevel) throws Exception {
        String level = (tournamentLevel != null && !tournamentLevel.isBlank())
                ? (tournamentLevel.trim().toLowerCase(Locale.ROOT).startsWith("play") ? "playoff" : "qual")
                : "qual";
        String path = "/v2.0/" + season + "/scores/" + eventCode + "/" + level;
        return fetchJsonWithCache(path);
    }

    /**
     * 获取指定赛季的赛事列表
     */
    /**
     * 获取指定赛季与赛事代码的参赛战队列表，处理自动翻页，并归一化为纯净 Team 列表
     *
     * @param season    FTC 赛季年份 (如 2024, 2025)
     * @param eventCode 赛事代码 (如 CNCMPLB, TXHOU)
     * @return 归一化后的战队列表 JsonArray
     */
    public JsonArray fetchNormalizedTeams(int season, String eventCode) throws Exception {
        JsonArray allTeams = new JsonArray();
        int page = 1;
        int pageTotal = 1;

        do {
            String path = "/v2.0/" + season + "/teams?eventCode=" + eventCode + "&page=" + page;
            JsonObject rawObj = fetchJsonWithCache(path);
            if (rawObj == null || !rawObj.has("teams") || rawObj.get("teams").isJsonNull()) {
                break;
            }

            if (rawObj.has("pageTotal") && !rawObj.get("pageTotal").isJsonNull()) {
                pageTotal = rawObj.get("pageTotal").getAsInt();
            }

            JsonArray teamsArr = rawObj.getAsJsonArray("teams");
            for (JsonElement tElem : teamsArr) {
                if (!tElem.isJsonObject()) continue;
                JsonObject t = tElem.getAsJsonObject();

                int teamNum = t.has("teamNumber") && !t.get("teamNumber").isJsonNull() ? t.get("teamNumber").getAsInt() : 0;
                if (teamNum <= 0) continue;

                String nameFull = t.has("nameFull") && !t.get("nameFull").isJsonNull() ? t.get("nameFull").getAsString() : "Team " + teamNum;
                String robotName = t.has("robotName") && !t.get("robotName").isJsonNull() ? t.get("robotName").getAsString() : "";
                String city = t.has("city") && !t.get("city").isJsonNull() ? t.get("city").getAsString() : "";
                String country = t.has("country") && !t.get("country").isJsonNull() ? t.get("country").getAsString() : "";

                JsonObject normTeam = new JsonObject();
                normTeam.addProperty("teamNumber", teamNum);
                normTeam.addProperty("nameFull", nameFull);
                normTeam.addProperty("robotName", robotName);
                normTeam.addProperty("city", city);
                normTeam.addProperty("country", country);

                allTeams.add(normTeam);
            }

            page++;
        } while (page <= pageTotal && page <= 20);

        return allTeams;
    }

    /**
     * 获取指定赛季与赛事代码的队伍排名列表，并归一化为纯净 Ranking 列表
     *
     * @param season    FTC 赛季年份 (如 2024, 2025)
     * @param eventCode 赛事代码 (如 CNCMPLB, AUCMP)
     * @return 归一化后的官方排名 JsonArray
     */
    public JsonArray fetchNormalizedRankings(int season, String eventCode) throws Exception {
        if ("BIOBUZZ_SYNTHETIC".equalsIgnoreCase(eventCode) || "SYNTHETIC".equalsIgnoreCase(eventCode)) {
            return generateSyntheticBiobuzzRankings();
        }

        String path = "/v2.0/" + season + "/rankings/" + eventCode;
        JsonObject rawObj = fetchJsonWithCache(path);
        JsonArray rawRankings = null;
        if (rawObj != null) {
            if (rawObj.has("rankings") && !rawObj.get("rankings").isJsonNull() && rawObj.get("rankings").isJsonArray()) {
                rawRankings = rawObj.getAsJsonArray("rankings");
            } else if (rawObj.has("Rankings") && !rawObj.get("Rankings").isJsonNull() && rawObj.get("Rankings").isJsonArray()) {
                rawRankings = rawObj.getAsJsonArray("Rankings");
            }
        }
        if (rawRankings == null) {
            return new JsonArray();
        }

        JsonArray normalizedRankings = new JsonArray();

        for (JsonElement rElem : rawRankings) {
            if (!rElem.isJsonObject()) continue;
            JsonObject r = rElem.getAsJsonObject();

            int rank = r.has("rank") && !r.get("rank").isJsonNull() ? r.get("rank").getAsInt() : (r.has("Rank") && !r.get("Rank").isJsonNull() ? r.get("Rank").getAsInt() : 0);
            int teamNum = r.has("teamNumber") && !r.get("teamNumber").isJsonNull() ? r.get("teamNumber").getAsInt() : (r.has("TeamNumber") && !r.get("TeamNumber").isJsonNull() ? r.get("TeamNumber").getAsInt() : 0);
            if (teamNum <= 0) continue;

            JsonObject normRank = new JsonObject();
            normRank.addProperty("rank", rank);
            normRank.addProperty("teamNumber", teamNum);

            copyDoubleProperty(r, normRank, "sortOrder1", "SortOrder1");
            copyDoubleProperty(r, normRank, "sortOrder2", "SortOrder2");
            copyDoubleProperty(r, normRank, "sortOrder3", "SortOrder3");
            copyDoubleProperty(r, normRank, "sortOrder4", "SortOrder4");
            copyDoubleProperty(r, normRank, "sortOrder5", "SortOrder5");
            copyDoubleProperty(r, normRank, "sortOrder6", "SortOrder6");
            copyIntProperty(r, normRank, "wins", "Wins");
            copyIntProperty(r, normRank, "losses", "Losses");
            copyIntProperty(r, normRank, "ties", "Ties");
            copyIntProperty(r, normRank, "qualMatchesPlayed", "QualMatchesPlayed");
            if (!normRank.has("qualMatchesPlayed")) {
                if (r.has("matchesPlayed") && !r.get("matchesPlayed").isJsonNull()) {
                    normRank.addProperty("qualMatchesPlayed", r.get("matchesPlayed").getAsInt());
                } else if (r.has("MatchesPlayed") && !r.get("MatchesPlayed").isJsonNull()) {
                    normRank.addProperty("qualMatchesPlayed", r.get("MatchesPlayed").getAsInt());
                }
            }
            copyIntProperty(r, normRank, "dq", "Dq");

            normalizedRankings.add(normRank);
        }

        return normalizedRankings;
    }

    /**
     * 获取指定赛季与赛事代码的评审与赛事奖项列表
     */
    public JsonArray fetchAwards(int season, String eventCode) throws Exception {
        if ("BIOBUZZ_SYNTHETIC".equalsIgnoreCase(eventCode) || "SYNTHETIC".equalsIgnoreCase(eventCode)) {
            return generateSyntheticBiobuzzAwards();
        }

        String path = "/v2.0/" + season + "/awards/" + eventCode;
        JsonObject rawObj = fetchJsonWithCache(path);
        JsonArray rawAwards = null;
        if (rawObj != null) {
            if (rawObj.has("awards") && !rawObj.get("awards").isJsonNull() && rawObj.get("awards").isJsonArray()) {
                rawAwards = rawObj.getAsJsonArray("awards");
            } else if (rawObj.has("Awards") && !rawObj.get("Awards").isJsonNull() && rawObj.get("Awards").isJsonArray()) {
                rawAwards = rawObj.getAsJsonArray("Awards");
            }
        }
        if (rawAwards == null) {
            return new JsonArray();
        }

        JsonArray normalizedAwards = new JsonArray();

        for (JsonElement aElem : rawAwards) {
            if (!aElem.isJsonObject()) continue;
            JsonObject a = aElem.getAsJsonObject();

            int teamNum = a.has("teamNumber") && !a.get("teamNumber").isJsonNull() ? a.get("teamNumber").getAsInt() : (a.has("TeamNumber") && !a.get("TeamNumber").isJsonNull() ? a.get("TeamNumber").getAsInt() : 0);
            String name = a.has("name") && !a.get("name").isJsonNull() ? a.get("name").getAsString() : (a.has("Name") && !a.get("Name").isJsonNull() ? a.get("Name").getAsString() : "");
            int series = a.has("series") && !a.get("series").isJsonNull() ? a.get("series").getAsInt() : (a.has("Series") && !a.get("Series").isJsonNull() ? a.get("Series").getAsInt() : 1);

            JsonObject normAward = new JsonObject();
            normAward.addProperty("teamNumber", teamNum);
            normAward.addProperty("name", name);
            normAward.addProperty("series", series);
            if (a.has("awardId")) normAward.addProperty("awardId", a.get("awardId").getAsInt());

            normalizedAwards.add(normAward);
        }

        return normalizedAwards;
    }

    /**
     * 获取指定赛季与赛事代码的选队联盟信息
     */
    public JsonArray fetchAlliances(int season, String eventCode) throws Exception {
        if ("BIOBUZZ_SYNTHETIC".equalsIgnoreCase(eventCode) || "SYNTHETIC".equalsIgnoreCase(eventCode)) {
            return generateSyntheticBiobuzzAlliances();
        }

        String path = "/v2.0/" + season + "/alliances/" + eventCode;
        JsonObject rawObj = fetchJsonWithCache(path);
        JsonArray rawAlliances = null;
        if (rawObj != null) {
            if (rawObj.has("alliances") && !rawObj.get("alliances").isJsonNull() && rawObj.get("alliances").isJsonArray()) {
                rawAlliances = rawObj.getAsJsonArray("alliances");
            } else if (rawObj.has("Alliances") && !rawObj.get("Alliances").isJsonNull() && rawObj.get("Alliances").isJsonArray()) {
                rawAlliances = rawObj.getAsJsonArray("Alliances");
            }
        }
        if (rawAlliances == null) {
            return new JsonArray();
        }

        JsonArray normalizedAlliances = new JsonArray();

        for (JsonElement el : rawAlliances) {
            if (!el.isJsonObject()) continue;
            JsonObject a = el.getAsJsonObject();

            int number = AdvancementCalculator.extractTeamNumber(a, "number", "Number");
            int captain = AdvancementCalculator.extractTeamNumber(a, "captain", "Captain");
            int round1 = AdvancementCalculator.extractTeamNumber(a, "round1", "Round1");
            int round2 = AdvancementCalculator.extractTeamNumber(a, "round2", "Round2");
            int round3 = AdvancementCalculator.extractTeamNumber(a, "round3", "Round3");
            int backup = AdvancementCalculator.extractTeamNumber(a, "backup", "Backup");

            JsonObject normAlliance = new JsonObject();
            normAlliance.addProperty("number", number);
            normAlliance.addProperty("captain", captain);
            normAlliance.addProperty("round1", round1);
            if (round2 > 0) normAlliance.addProperty("round2", round2);
            if (round3 > 0) normAlliance.addProperty("round3", round3);
            if (backup > 0) normAlliance.addProperty("backup", backup);
            if (a.has("name") && !a.get("name").isJsonNull()) {
                normAlliance.addProperty("name", a.get("name").getAsString());
            } else if (a.has("Name") && !a.get("Name").isJsonNull()) {
                normAlliance.addProperty("name", a.get("Name").getAsString());
            }

            normalizedAlliances.add(normAlliance);
        }

        return normalizedAlliances;
    }

    public JsonObject fetchOfficialAdvancementRaw(int season, String eventCode) {
        if (eventCode == null || eventCode.isBlank()
                || "BIOBUZZ_SYNTHETIC".equalsIgnoreCase(eventCode)
                || "SYNTHETIC".equalsIgnoreCase(eventCode)) {
            return null;
        }
        try {
            return fetchJsonWithCache("/v2.0/" + season + "/advancement/" + eventCode);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static final class SourceAdvancementInfo {
        final int ownSlots;
        final int siblingEstimatedSlots;
        final Map<Integer, String> preQualifiedFromByTeam;

        SourceAdvancementInfo(int ownSlots, int siblingEstimatedSlots, Map<Integer, String> preQualifiedFromByTeam) {
            this.ownSlots = ownSlots;
            this.siblingEstimatedSlots = siblingEstimatedSlots;
            this.preQualifiedFromByTeam = preQualifiedFromByTeam;
        }
    }

    private static boolean isSingleEventCode(String code) {
        return code != null && code.trim().matches("^[A-Za-z0-9_-]{1,32}$");
    }

    private Integer fetchRegionalChampionshipSlots(int season, String eventCode) {
        if (eventCode == null || eventCode.isBlank()
                || "BIOBUZZ_SYNTHETIC".equalsIgnoreCase(eventCode)
                || "SYNTHETIC".equalsIgnoreCase(eventCode)) {
            return null;
        }
        String normalizedCode = eventCode.trim().toUpperCase(Locale.ROOT);
        try {
            JsonArray arr = fetchJsonArrayWithCache("/v2.0/" + season + "/advancement");
            for (JsonElement el : arr) {
                if (!el.isJsonObject()) continue;
                JsonObject obj = el.getAsJsonObject();
                String rcmp = getStrCI(obj, "", "rcmpEventCode", "RcmpEventCode");
                if (!normalizedCode.equalsIgnoreCase(rcmp)) continue;
                int totalSlots = getIntCI(obj, 0, "totalSlots", "TotalSlots");
                if (totalSlots > 0) {
                    return totalSlots;
                }
            }
        } catch (Exception ignored) {
            return null;
        }
        return null;
    }

    private SourceAdvancementInfo fetchTargetAdvancementSources(int season, String currentEventCode, String advancesTo) {
        if (!isSingleEventCode(advancesTo)) {
            return new SourceAdvancementInfo(0, 0, Collections.emptyMap());
        }
        String normalizedCurrent = currentEventCode == null ? "" : currentEventCode.trim().toUpperCase(Locale.ROOT);
        String normalizedTarget = advancesTo.trim();
        int ownSlots = 0;
        List<Integer> siblingSlots = new ArrayList<>();
        Map<Integer, String> preQualifiedFromByTeam = new LinkedHashMap<>();

        try {
            JsonArray sources = fetchJsonArrayWithCache("/v2.0/" + season + "/advancement/" + normalizedTarget + "/source");
            for (JsonElement el : sources) {
                if (!el.isJsonObject()) continue;
                JsonObject src = el.getAsJsonObject();
                String fromCode = getStrCI(src, "", "advancedFrom", "AdvancedFrom").trim();
                int srcSlots = getIntCI(src, 0, "slots", "Slots");
                if (!normalizedCurrent.isEmpty() && normalizedCurrent.equalsIgnoreCase(fromCode)) {
                    if (srcSlots > 0) ownSlots = srcSlots;
                    continue;
                }
                if (srcSlots > 0) {
                    siblingSlots.add(srcSlots);
                }
                JsonArray advArr = null;
                if (src.has("advancement") && src.get("advancement").isJsonArray()) {
                    advArr = src.getAsJsonArray("advancement");
                } else if (src.has("Advancement") && src.get("Advancement").isJsonArray()) {
                    advArr = src.getAsJsonArray("Advancement");
                }
                if (advArr != null) {
                    for (JsonElement aEl : advArr) {
                        if (!aEl.isJsonObject()) continue;
                        JsonObject item = aEl.getAsJsonObject();
                        int teamNum = AdvancementCalculator.extractTeamNumber(item, "team", "teamNumber", "displayTeam", "Team", "TeamNumber");
                        if (teamNum <= 0) continue;
                        boolean declined = item.has("declined") && !item.get("declined").isJsonNull() && item.get("declined").getAsBoolean();
                        if (declined) continue;
                        String st = getStrCI(item, "", "status", "Status").trim().toUpperCase(Locale.ROOT);
                        int slot = getIntCI(item, 0, "slot", "Slot");
                        if ("FIRST".equals(st) || (st.isEmpty() && slot > 0)) {
                            preQualifiedFromByTeam.putIfAbsent(teamNum, fromCode.isEmpty() ? normalizedTarget : fromCode);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            return new SourceAdvancementInfo(0, 0, Collections.emptyMap());
        }

        return new SourceAdvancementInfo(ownSlots, computeModeOrMedian(siblingSlots), preQualifiedFromByTeam);
    }

    private static int computeModeOrMedian(List<Integer> values) {
        if (values == null || values.isEmpty()) return 0;
        Map<Integer, Integer> freq = new HashMap<>();
        for (int v : values) {
            if (v > 0) freq.merge(v, 1, Integer::sum);
        }
        if (freq.isEmpty()) return 0;
        int maxCount = 0;
        for (int c : freq.values()) {
            if (c > maxCount) maxCount = c;
        }
        List<Integer> modes = new ArrayList<>();
        for (Map.Entry<Integer, Integer> e : freq.entrySet()) {
            if (e.getValue() == maxCount) modes.add(e.getKey());
        }
        if (modes.size() == 1) {
            return modes.get(0);
        }
        // Tie-break multiple modes using the median of all positive sibling values
        List<Integer> sorted = new ArrayList<>(values);
        Collections.sort(sorted);
        return sorted.get(sorted.size() / 2);
    }

    private static JsonObject mergePreQualifiedIntoOfficialAdvancement(
            JsonObject rawOfficialAdv,
            Map<Integer, String> preQualifiedFromByTeam
    ) {
        if (preQualifiedFromByTeam == null || preQualifiedFromByTeam.isEmpty()) {
            return rawOfficialAdv;
        }
        // Deep-copy so we never mutate the cached JsonObject returned by fetchJsonWithCache.
        JsonObject copy = rawOfficialAdv != null ? rawOfficialAdv.deepCopy() : new JsonObject();
        JsonArray advArr;
        if (copy.has("advancement") && copy.get("advancement").isJsonArray()) {
            advArr = copy.getAsJsonArray("advancement");
        } else {
            advArr = new JsonArray();
            copy.add("advancement", advArr);
        }
        Set<Integer> existingTeams = new HashSet<>();
        for (JsonElement el : advArr) {
            if (!el.isJsonObject()) continue;
            int tn = AdvancementCalculator.extractTeamNumber(el.getAsJsonObject(), "team", "teamNumber", "displayTeam", "Team", "TeamNumber");
            if (tn > 0) existingTeams.add(tn);
        }
        for (Map.Entry<Integer, String> entry : preQualifiedFromByTeam.entrySet()) {
            int teamNum = entry.getKey();
            if (existingTeams.contains(teamNum)) continue;
            JsonObject slotObj = new JsonObject();
            slotObj.addProperty("team", teamNum);
            slotObj.addProperty("slot", 0);
            slotObj.addProperty("criteria", "Advanced from " + entry.getValue());
            slotObj.addProperty("declined", false);
            slotObj.addProperty("status", "ALREADY_ADVANCING");
            advArr.add(slotObj);
        }
        return copy;
    }

    /**
     * 查询 FTC 官方晋级名额 (slots)：
     * 1) 直接 /advancement/{eventCode} 的 slots > 0；
     * 2) /v2.0/{season}/advancement 区域赛分配表；
     * 3) /v2.0/{season}/advancement/{advancesTo}/source 本场或同赛区参考名额；
     * 4) 若明确无晋级返回 0，否则回退默认 4。
     */
    public int fetchOfficialAdvancementSlots(int season, String eventCode) {
        JsonObject rawAdv = fetchOfficialAdvancementRaw(season, eventCode);
        if (rawAdv != null) {
            int directSlots = AdvancementCalculator.extractTeamNumber(rawAdv, "slots", "Slots");
            if (directSlots > 0) {
                return directSlots;
            }
        }
        Integer regionalSlots = fetchRegionalChampionshipSlots(season, eventCode);
        if (regionalSlots != null && regionalSlots > 0) {
            return regionalSlots;
        }
        String advancesTo = rawAdv != null ? getStrCI(rawAdv, "", "advancesTo", "AdvancesTo").trim() : "";
        if (isSingleEventCode(advancesTo)) {
            SourceAdvancementInfo srcInfo = fetchTargetAdvancementSources(season, eventCode, advancesTo);
            if (srcInfo.ownSlots > 0) return srcInfo.ownSlots;
            if (srcInfo.siblingEstimatedSlots > 0) return srcInfo.siblingEstimatedSlots;
        }
        if (AdvancementCalculator.isOfficialNonAdvancing(rawAdv)) {
            return 0;
        }
        return AdvancementCalculator.DEFAULT_ADVANCEMENT_SLOTS;
    }

    /**
     * 根据 FTC Events API v2.0 /events?eventCode=... 判断赛事类型是否天然不存在晋级名额
     * （如 Scrimmage、League Meet、FIRST Championship、Premier、Off-Season 等）。
     * 绝不排除 Qualifier("2")、LeagueTournament("3")、Regional/State Championship("4")、SuperQualifier("5")。
     */
    boolean isNonAdvancingEventType(int season, String eventCode) {
        if (eventCode == null || eventCode.isBlank()
                || "BIOBUZZ_SYNTHETIC".equalsIgnoreCase(eventCode)
                || "SYNTHETIC".equalsIgnoreCase(eventCode)) {
            return false;
        }
        String normalizedCode = eventCode.trim().toUpperCase(Locale.ROOT);
        try {
            JsonObject rawObj = fetchJsonWithCache("/v2.0/" + season + "/events?eventCode=" + normalizedCode);
            if (rawObj == null || !rawObj.has("events") || !rawObj.get("events").isJsonArray()) {
                return false;
            }
            Set<String> nonAdvancingTypes = Set.of("0", "1", "6", "7", "10", "11", "12", "13", "14", "15", "17");
            String[] nonAdvancingKeywords = {
                    "scrimmage", "league meet", "first championship", "world championship",
                    "premier", "off-season", "offseason", "kickoff", "workshop",
                    "demo", "exhibition", "practice", "volunteer"
            };
            for (JsonElement el : rawObj.getAsJsonArray("events")) {
                if (!el.isJsonObject()) continue;
                JsonObject eObj = el.getAsJsonObject();
                String code = getStrCI(eObj, "", "code");
                if (!normalizedCode.equalsIgnoreCase(code)) continue;
                String type = getStrCI(eObj, "", "type").trim();
                if (nonAdvancingTypes.contains(type)) {
                    return true;
                }
                String typeName = getStrCI(eObj, "", "typeName").toLowerCase(Locale.ROOT);
                boolean isProtectedAdvancingName = typeName.contains("regional")
                        || typeName.contains("state")
                        || typeName.contains("qualifier")
                        || typeName.contains("league tournament");
                if (!isProtectedAdvancingName && !typeName.isEmpty()) {
                    for (String kw : nonAdvancingKeywords) {
                        if (typeName.contains(kw)) {
                            return true;
                        }
                    }
                }
                return false;
            }
        } catch (Exception ignored) {
            return false;
        }
        return false;
    }

    /**
     * 实时汇算指定赛事全部战队的 FTC 官方标准晋级分（优先读取官方赛事 slots，回退默认 4）
     */
    public JsonArray fetchAdvancement(int season, String eventCode) throws Exception {
        return fetchAdvancement(season, eventCode, (Integer) null);
    }

    /**
     * 实时汇算指定赛事全部战队的 FTC 官方标准晋级分 (支持自定义晋级名额)
     */
    public JsonArray fetchAdvancement(int season, String eventCode, int advancementSlots) throws Exception {
        return fetchAdvancement(season, eventCode, Integer.valueOf(advancementSlots));
    }

    /**
     * 实时汇算指定赛事全部战队的 FTC 官方标准晋级分与顺延状态（当 explicitSlots 为 null 或 <= 0 时自动读取官方 slots 与晋级状态）
     */
    public JsonArray fetchAdvancement(int season, String eventCode, Integer explicitSlots) throws Exception {
        JsonArray rankings = fetchNormalizedRankings(season, eventCode);
        JsonArray alliances = fetchAlliances(season, eventCode);
        JsonArray awards = fetchAwards(season, eventCode);
        JsonArray matches = fetchNormalizedMatches(season, eventCode, null);

        JsonObject rawOfficialAdv = fetchOfficialAdvancementRaw(season, eventCode);
        boolean hasExplicitSlots = explicitSlots != null && explicitSlots > 0;
        String advancesTo = rawOfficialAdv != null ? getStrCI(rawOfficialAdv, "", "advancesTo", "AdvancesTo").trim() : "";
        SourceAdvancementInfo sourceInfo = null;

        int resolvedSlots = 0;
        String slotsSource = "FALLBACK";
        if (hasExplicitSlots) {
            resolvedSlots = explicitSlots;
            slotsSource = "OVERRIDE";
        } else {
            int directSlots = rawOfficialAdv != null
                    ? AdvancementCalculator.extractTeamNumber(rawOfficialAdv, "slots", "Slots")
                    : -1;
            if (directSlots > 0) {
                resolvedSlots = directSlots;
                slotsSource = "OFFICIAL";
            } else {
                Integer regionalSlots = fetchRegionalChampionshipSlots(season, eventCode);
                if (regionalSlots != null && regionalSlots > 0) {
                    resolvedSlots = regionalSlots;
                    slotsSource = "OFFICIAL";
                } else if (isSingleEventCode(advancesTo)) {
                    sourceInfo = fetchTargetAdvancementSources(season, eventCode, advancesTo);
                    if (sourceInfo.ownSlots > 0) {
                        resolvedSlots = sourceInfo.ownSlots;
                        slotsSource = "OFFICIAL";
                    } else if (sourceInfo.siblingEstimatedSlots > 0) {
                        resolvedSlots = sourceInfo.siblingEstimatedSlots;
                        slotsSource = "SIBLING_API";
                    }
                }
            }
            if (resolvedSlots <= 0) {
                if (AdvancementCalculator.isOfficialNonAdvancing(rawOfficialAdv)) {
                    return new JsonArray();
                }
                boolean missingOfficialSlots = rawOfficialAdv == null
                        || ((!rawOfficialAdv.has("slots") || rawOfficialAdv.get("slots").isJsonNull())
                        && (!rawOfficialAdv.has("Slots") || rawOfficialAdv.get("Slots").isJsonNull()));
                if (missingOfficialSlots && isNonAdvancingEventType(season, eventCode)) {
                    return new JsonArray();
                }
                resolvedSlots = AdvancementCalculator.DEFAULT_ADVANCEMENT_SLOTS;
                slotsSource = "FALLBACK";
            }
        }

        if (isSingleEventCode(advancesTo) && sourceInfo == null) {
            sourceInfo = fetchTargetAdvancementSources(season, eventCode, advancesTo);
        }
        JsonObject mergedOfficialAdv = sourceInfo != null
                ? mergePreQualifiedIntoOfficialAdvancement(rawOfficialAdv, sourceInfo.preQualifiedFromByTeam)
                : rawOfficialAdv;

        // 如果官方 rankings 尚未产生，但已有队伍名单，则按队伍名单构建默认 rank
        if (rankings.size() == 0) {
            JsonArray teams = fetchNormalizedTeams(season, eventCode);
            for (int i = 0; i < teams.size(); i++) {
                JsonObject t = teams.get(i).getAsJsonObject();
                JsonObject r = new JsonObject();
                r.addProperty("rank", i + 1);
                r.addProperty("teamNumber", t.get("teamNumber").getAsInt());
                rankings.add(r);
            }
        }

        return AdvancementCalculator.calculateAdvancement(
                rankings, alliances, awards, matches, resolvedSlots, mergedOfficialAdv, hasExplicitSlots, slotsSource);
    }

    private static void copyDoubleProperty(JsonObject src, JsonObject dst, String primaryKey, String fallbackKey) {
        if (src.has(primaryKey) && !src.get(primaryKey).isJsonNull()) {
            dst.addProperty(primaryKey, src.get(primaryKey).getAsDouble());
        } else if (src.has(fallbackKey) && !src.get(fallbackKey).isJsonNull()) {
            dst.addProperty(primaryKey, src.get(fallbackKey).getAsDouble());
        }
    }

    private static void copyIntProperty(JsonObject src, JsonObject dst, String primaryKey, String fallbackKey) {
        if (src.has(primaryKey) && !src.get(primaryKey).isJsonNull()) {
            dst.addProperty(primaryKey, src.get(primaryKey).getAsInt());
        } else if (src.has(fallbackKey) && !src.get(fallbackKey).isJsonNull()) {
            dst.addProperty(primaryKey, src.get(fallbackKey).getAsInt());
        }
    }

    /**
     * 校验指定赛季下是否存在特定的 FTC 官方赛事代码
     *
     * @param season    FTC 赛季年份 (如 2024, 2025)
     * @param eventCode 赛事代码 (如 CNCMPLB, AUCMP)
     * @return 存在且有效则返回 true，否则返回 false
     */
    public boolean eventExists(int season, String eventCode) throws Exception {
        if (eventCode == null || eventCode.isBlank()) {
            return false;
        }
        String normalizedCode = eventCode.trim().toUpperCase(Locale.ROOT);
        String path = "/v2.0/" + season + "/events?eventCode=" + normalizedCode;
        JsonObject rawObj = fetchJsonWithCache(path);
        if (rawObj == null || !rawObj.has("events") || rawObj.get("events").isJsonNull()) {
            return false;
        }
        JsonArray events = rawObj.getAsJsonArray("events");
        if (events.size() == 0) {
            return false;
        }
        for (JsonElement eElem : events) {
            if (!eElem.isJsonObject()) continue;
            JsonObject eObj = eElem.getAsJsonObject();
            if (eObj.has("code") && !eObj.get("code").isJsonNull()) {
                if (normalizedCode.equalsIgnoreCase(eObj.get("code").getAsString())) {
                    return true;
                }
            }
        }
        return false;
    }

    private JsonArray fetchJsonArrayWithCache(String path) throws Exception {
        CacheEntry cached = cache.get(path);
        if (cached != null && !cached.isExpired()) {
            return (cached.data != null && cached.data.isJsonArray()) ? cached.data.getAsJsonArray() : new JsonArray();
        }

        HttpRequest.Builder reqBuilder = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + path))
                .header("Authorization", basicAuthHeader)
                .header("Accept", "application/json")
                .timeout(Duration.ofSeconds(12))
                .GET();

        if (cached != null) {
            if (cached.etag != null && !cached.etag.isBlank()) {
                reqBuilder.header("If-None-Match", cached.etag);
            }
            if (cached.lastModified != null && !cached.lastModified.isBlank()) {
                reqBuilder.header("If-Modified-Since", cached.lastModified);
            }
        }

        HttpResponse<String> response = httpClient.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofString());

        if (response.statusCode() == 304 && cached != null) {
            putCacheEntry(path, new CacheEntry(clock, cacheTtlMs, cached.lastModified, cached.etag, cached.data));
            return (cached.data != null && cached.data.isJsonArray()) ? cached.data.getAsJsonArray() : new JsonArray();
        }

        if (response.statusCode() >= 200 && response.statusCode() < 300) {
            String body = response.body();
            JsonElement parsed = JsonParser.parseString(body != null && !body.isBlank() ? body : "[]");
            String lastModified = response.headers().firstValue("Last-Modified").orElse(null);
            String etag = response.headers().firstValue("ETag").orElse(null);

            putCacheEntry(path, new CacheEntry(clock, cacheTtlMs, lastModified, etag, parsed));
            return parsed.isJsonArray() ? parsed.getAsJsonArray() : new JsonArray();
        }

        if (response.statusCode() == 404) {
            return new JsonArray();
        }

        throw new RuntimeException("FTC API request failed [" + response.statusCode() + "]: " + response.body());
    }

    private JsonObject fetchJsonWithCache(String path) throws Exception {
        CacheEntry cached = cache.get(path);
        if (cached != null && !cached.isExpired()) {
            return (cached.data != null && cached.data.isJsonObject()) ? cached.data.getAsJsonObject() : new JsonObject();
        }

        HttpRequest.Builder reqBuilder = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + path))
                .header("Authorization", basicAuthHeader)
                .header("Accept", "application/json")
                .timeout(Duration.ofSeconds(12))
                .GET();

        if (cached != null) {
            if (cached.etag != null && !cached.etag.isBlank()) {
                reqBuilder.header("If-None-Match", cached.etag);
            }
            if (cached.lastModified != null && !cached.lastModified.isBlank()) {
                reqBuilder.header("If-Modified-Since", cached.lastModified);
            }
        }

        HttpResponse<String> response = httpClient.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofString());

        if (response.statusCode() == 304 && cached != null) {
            // 304 Not Modified: 刷新缓存有效期并返回
            putCacheEntry(path, new CacheEntry(clock, cacheTtlMs, cached.lastModified, cached.etag, cached.data));
            return (cached.data != null && cached.data.isJsonObject()) ? cached.data.getAsJsonObject() : new JsonObject();
        }

        if (response.statusCode() >= 200 && response.statusCode() < 300) {
            String body = response.body();
            JsonElement parsed = JsonParser.parseString(body != null && !body.isBlank() ? body : "{}");
            String lastModified = response.headers().firstValue("Last-Modified").orElse(null);
            String etag = response.headers().firstValue("ETag").orElse(null);

            putCacheEntry(path, new CacheEntry(clock, cacheTtlMs, lastModified, etag, parsed));
            return parsed.isJsonObject() ? parsed.getAsJsonObject() : new JsonObject();
        }

        if (response.statusCode() == 404) {
            return new JsonObject();
        }

        throw new RuntimeException("FTC API request failed [" + response.statusCode() + "]: " + response.body());
    }

    void putCacheEntry(String path, CacheEntry entry) {
        long now = clock.millis();
        long staleCutoffMs = Math.max(cacheTtlMs * STALE_EVICT_MULTIPLIER, 300_000L);
        cache.entrySet().removeIf(e -> (now - e.getValue().expiresAt) > staleCutoffMs);
        while (cache.size() >= MAX_CACHE_ENTRIES && !cache.containsKey(path)) {
            String oldestKey = null;
            long earliestExpiry = Long.MAX_VALUE;
            for (Map.Entry<String, CacheEntry> e : cache.entrySet()) {
                if (e.getValue().expiresAt < earliestExpiry) {
                    earliestExpiry = e.getValue().expiresAt;
                    oldestKey = e.getKey();
                }
            }
            if (oldestKey == null) break;
            cache.remove(oldestKey);
        }
        cache.put(path, entry);
    }

    int getCacheSize() {
        return cache.size();
    }

    public void clearCache() {
        cache.clear();
    }

    public static JsonArray generateSyntheticBiobuzzMatches() {
        JsonArray matches = new JsonArray();
        int[][] matchPairings = {
            {27570, 11115, 11260, 8644},
            {8417, 18457, 18219, 19600},
            {16461, 14295, 12808, 10011},
            {16379, 12599, 19743, 22312},
            {27570, 8417, 14295, 12599},
            {11115, 18457, 11260, 16379},
            {8644, 18219, 16461, 19743},
            {19600, 12808, 10011, 22312},
            {27570, 19600, 16379, 10011},
            {11115, 12808, 8417, 22312},
            {11260, 18219, 14295, 19743},
            {8644, 18457, 16461, 12599}
        };

        int[] redScores = {128, 98, 115, 102, 134, 110, 88, 122, 140, 118, 95, 105};
        int[] blueScores = {112, 105, 92, 118, 108, 125, 114, 85, 96, 102, 110, 115};
        int[] redTips = {4, 3, 3, 2, 5, 3, 2, 4, 5, 3, 2, 3};
        int[] blueTips = {3, 3, 2, 4, 3, 4, 3, 2, 2, 3, 3, 4};

        for (int i = 0; i < matchPairings.length; i++) {
            int matchNum = i + 1;
            JsonObject m = new JsonObject();
            m.addProperty("matchNum", matchNum);
            m.addProperty("tournamentLevel", "QUALIFICATION");

            JsonObject scoresObj = new JsonObject();
            JsonObject redObj = new JsonObject();
            redObj.addProperty("penaltyPointsCommitted", 0);
            redObj.addProperty("totalPointsNp", redScores[i]);
            redObj.addProperty("finalScore", redScores[i]);
            redObj.addProperty("totalTips", redTips[i]);

            JsonObject blueObj = new JsonObject();
            blueObj.addProperty("penaltyPointsCommitted", 0);
            blueObj.addProperty("totalPointsNp", blueScores[i]);
            blueObj.addProperty("finalScore", blueScores[i]);
            blueObj.addProperty("totalTips", blueTips[i]);

            scoresObj.add("red", redObj);
            scoresObj.add("blue", blueObj);
            m.add("scores", scoresObj);

            JsonArray teamsArr = new JsonArray();
            int[] pairing = matchPairings[i];
            addSyntheticTeam(teamsArr, pairing[0], "Red1", "Red");
            addSyntheticTeam(teamsArr, pairing[1], "Red2", "Red");
            addSyntheticTeam(teamsArr, pairing[2], "Blue1", "Blue");
            addSyntheticTeam(teamsArr, pairing[3], "Blue2", "Blue");
            m.add("teams", teamsArr);

            matches.add(m);
        }
        return matches;
    }

    private static void addSyntheticTeam(JsonArray arr, int teamNum, String station, String alliance) {
        JsonObject t = new JsonObject();
        t.addProperty("teamNumber", teamNum);
        t.addProperty("station", station);
        t.addProperty("alliance", alliance);
        t.addProperty("dq", false);
        t.addProperty("onField", true);
        arr.add(t);
    }

    public static JsonArray generateSyntheticBiobuzzTeams() {
        JsonArray teams = new JsonArray();
        int[] numbers = {
            27570, 11115, 11260, 8644, 8417, 18457, 18219, 19600,
            16461, 14295, 12808, 10011, 16379, 12599, 19743, 22312
        };
        String[] names = {
            "Titanium Bear", "Gluten Free", "Up-A-Creek Robotics", "The Brainstormers",
            "The 'Lectric Legends", "Mechanical Paradox", "Iron Bears", "Cyber Hawkeyes",
            "Infinite Turtle", "Operation T.A.C.", "RevAmped Robotics", "Thunderbots",
            "KookyBotz", "Overcharged", "BioVipers", "RoboSwarm"
        };
        String[] cities = {
            "Chengdu", "Hollis", "Longmont", "Lexington",
            "Lancaster", "Woodstock", "Highland Park", "Shanghai",
            "Beijing", "Orange", "Portland", "Bellevue",
            "San Jose", "San Diego", "Austin", "Seattle"
        };
        String[] countries = {
            "China", "USA", "USA", "USA",
            "USA", "USA", "USA", "China",
            "China", "USA", "USA", "USA",
            "USA", "USA", "USA", "USA"
        };

        for (int i = 0; i < numbers.length; i++) {
            JsonObject t = new JsonObject();
            t.addProperty("teamNumber", numbers[i]);
            t.addProperty("nameFull", names[i]);
            t.addProperty("robotName", "Robot " + numbers[i]);
            t.addProperty("city", cities[i]);
            t.addProperty("country", countries[i]);
            teams.add(t);
        }
        return teams;
    }

    public static JsonArray generateSyntheticBiobuzzRankings() {
        JsonArray rankings = new JsonArray();
        int[] numbers = {
            27570, 11115, 8417, 18457, 11260, 8644, 18219, 19600,
            16461, 14295, 12808, 10011, 16379, 12599, 19743, 22312
        };
        for (int i = 0; i < numbers.length; i++) {
            JsonObject r = new JsonObject();
            r.addProperty("rank", i + 1);
            r.addProperty("teamNumber", numbers[i]);
            r.addProperty("sortOrder1", 2.0 - (i * 0.1));
            r.addProperty("sortOrder2", 130.0 - (i * 4));
            r.addProperty("wins", Math.max(0, 5 - (i / 3)));
            r.addProperty("losses", Math.min(5, i / 3));
            r.addProperty("ties", 0);
            r.addProperty("qualMatchesPlayed", 5);
            rankings.add(r);
        }
        return rankings;
    }

    public static JsonArray generateSyntheticBiobuzzAlliances() {
        JsonArray alliances = new JsonArray();
        int[][] seeds = {
            {1, 27570, 11115},
            {2, 8417, 18457},
            {3, 11260, 8644},
            {4, 18219, 19600}
        };
        for (int[] s : seeds) {
            JsonObject a = new JsonObject();
            a.addProperty("number", s[0]);
            a.addProperty("captain", s[1]);
            a.addProperty("round1", s[2]);
            a.addProperty("name", "Alliance " + s[0]);
            alliances.add(a);
        }
        return alliances;
    }

    public static JsonArray generateSyntheticBiobuzzAwards() {
        JsonArray awards = new JsonArray();
        // Inspire Award 1st, 2nd, 3rd
        addSyntheticAward(awards, "Inspire Award", 1, 27570);
        addSyntheticAward(awards, "Inspire Award", 2, 8417);
        addSyntheticAward(awards, "Inspire Award", 3, 11260);

        // Winning / Finalist Alliances
        addSyntheticAward(awards, "Winning Alliance Captain", 1, 27570);
        addSyntheticAward(awards, "Winning Alliance 1st Pick", 1, 11115);
        addSyntheticAward(awards, "Finalist Alliance Captain", 2, 8417);
        addSyntheticAward(awards, "Finalist Alliance 1st Pick", 2, 18457);

        // Other judged team awards
        addSyntheticAward(awards, "Think Award", 1, 18457);
        addSyntheticAward(awards, "Connect Award", 1, 8644);
        addSyntheticAward(awards, "Innovate Award", 1, 18219);
        addSyntheticAward(awards, "Design Award", 1, 19600);
        addSyntheticAward(awards, "Motivate Award", 1, 16461);
        addSyntheticAward(awards, "Control Award", 1, 14295);

        return awards;
    }

    private static void addSyntheticAward(JsonArray awards, String name, int series, int teamNum) {
        JsonObject a = new JsonObject();
        a.addProperty("name", name);
        a.addProperty("series", series);
        a.addProperty("teamNumber", teamNum);
        awards.add(a);
    }
}
