package com.bear27570.app.routes;

import com.bear27570.app.dao.EventDao;
import com.bear27570.app.dao.ScheduleDao;
import com.bear27570.app.model.MatchScheduleItem;
import com.bear27570.app.model.ScoutAssignment;
import com.bear27570.app.model.ScoutingEvent;
import com.bear27570.app.util.DbUtil;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import io.javalin.config.RoutesConfig;
import org.jdbi.v3.core.Jdbi;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.*;

import static com.bear27570.app.routes.ApiRoutes.asString;

public class ScheduleRoutes {

    private static final Logger logger = LoggerFactory.getLogger(ScheduleRoutes.class);
    private final Jdbi jdbi;
    private final Gson gson;

    public ScheduleRoutes(Jdbi jdbi, Gson gson) {
        this.jdbi = jdbi;
        this.gson = gson;
    }

    public void register(RoutesConfig routes) {
        // 1. 获取赛事的完整赛程与排班
        routes.get("/api/events/{id}/schedule", ctx -> {
            String eventId = ctx.pathParam("id");
            String userId = ctx.attribute("userId");
            if (userId != null) {
                boolean isMember = jdbi.withExtension(EventDao.class, dao -> dao.isMember(eventId, userId));
                if (!isMember) {
                    throw new io.javalin.http.ForbiddenResponse("Not a member of this event");
                }
            }
            List<MatchScheduleItem> schedules = jdbi.withExtension(ScheduleDao.class, dao -> dao.findSchedulesByEvent(eventId));
            List<ScoutAssignment> assignments = jdbi.withExtension(ScheduleDao.class, dao -> dao.findAssignmentsByEvent(eventId));

            Map<String, Object> result = new HashMap<>();
            result.put("schedules", schedules);
            result.put("assignments", assignments);
            ctx.result(gson.toJson(result)).contentType("application/json");
        });

        // 2. 批量导入/保存赛程
        routes.post("/api/events/{id}/schedule/batch", ctx -> {
            String eventId = ctx.pathParam("id");
            String userId = ctx.attribute("userId");
            ScoutingEvent event = jdbi.withExtension(EventDao.class, dao -> dao.findById(eventId));
            if (event == null) {
                throw new io.javalin.http.NotFoundResponse("Event not found");
            }
            if (userId == null || !userId.equals(event.getHostId())) {
                throw new io.javalin.http.ForbiddenResponse("Only the event host can modify match schedule or assignments");
            }

            JsonObject body;
            try {
                body = gson.fromJson(ctx.body(), JsonObject.class);
            } catch (com.google.gson.JsonSyntaxException e) {
                ctx.status(400).result("Invalid JSON payload");
                return;
            }
            if (body == null || !body.has("items") || !body.get("items").isJsonArray()) {
                ctx.status(400).result("items array required");
                return;
            }

            boolean replace = getBoolOrDefault(body, "replace", false);
            JsonArray itemsArray = body.getAsJsonArray("items");
            List<MatchScheduleItem> items = new ArrayList<>();

            for (JsonElement el : itemsArray) {
                if (!el.isJsonObject()) continue;
                JsonObject obj = el.getAsJsonObject();
                int matchNumber = getIntOrDefault(obj, "matchNumber", 0);
                if (matchNumber <= 0) continue;

                String tournamentLevel = normalizeTournamentLevel(getStrOrDefault(obj, "tournamentLevel", "QUALIFICATION"));
                int rawSeries = getIntOrDefault(obj, "series", 0);
                if (rawSeries < 0) {
                    ctx.status(400).result("series must be >= 0");
                    return;
                }
                int series = normalizeSeries(rawSeries, tournamentLevel);
                String description = normalizeDescription(getStrOrDefault(obj, "description", null));
                int red1 = getIntOrDefault(obj, "red1", 0);
                int red2 = getIntOrDefault(obj, "red2", 0);
                int blue1 = getIntOrDefault(obj, "blue1", 0);
                int blue2 = getIntOrDefault(obj, "blue2", 0);

                String rawId = getStrOrDefault(obj, "id", "");
                String id = !rawId.isBlank() ? rawId : buildScheduleId(eventId, matchNumber, tournamentLevel, series);

                items.add(new MatchScheduleItem(id, eventId, matchNumber, tournamentLevel, series, description, red1, red2, blue1, blue2));
            }

            List<ScoutAssignment> explicitAssignments = new ArrayList<>();
            if (body.has("assignments") && body.get("assignments").isJsonArray()) {
                JsonArray arr = body.getAsJsonArray("assignments");
                for (JsonElement el : arr) {
                    if (!el.isJsonObject()) continue;
                    ScoutAssignment parsed = parseAssignmentObject(eventId, el.getAsJsonObject());
                    if (parsed != null) {
                        explicitAssignments.add(parsed);
                    }
                }
            }

            try {
                synchronized (DbUtil.RECORD_WRITE_LOCK) {
                    DbUtil.withDeadlockRetry(() -> jdbi.useTransaction(handle -> {
                        ScheduleDao dao = handle.attach(ScheduleDao.class);
                        if (replace) {
                            dao.clearSchedulesByEvent(eventId);
                            // 若覆盖赛程，现有排班也一并清空重建
                            dao.clearAssignmentsByEvent(eventId);
                        }
                        for (MatchScheduleItem item : items) {
                            item.setId(resolveSafeSchedulePk(handle, item));
                            dao.upsertSchedule(item);

                            // 自动初始化 4 个工位的留空排班（若尚不存在）
                            initStationAssignment(handle, dao, eventId, item.getMatchNumber(), item.getTournamentLevel(), item.getSeries(), "red1", item.getRed1());
                            initStationAssignment(handle, dao, eventId, item.getMatchNumber(), item.getTournamentLevel(), item.getSeries(), "red2", item.getRed2());
                            initStationAssignment(handle, dao, eventId, item.getMatchNumber(), item.getTournamentLevel(), item.getSeries(), "blue1", item.getBlue1());
                            initStationAssignment(handle, dao, eventId, item.getMatchNumber(), item.getTournamentLevel(), item.getSeries(), "blue2", item.getBlue2());
                        }

                        for (ScoutAssignment a : explicitAssignments) {
                            a.setId(resolveSafeAssignmentPk(handle, a));
                            dao.upsertAssignment(a);
                        }
                    }));
                }
            } catch (io.javalin.http.HttpResponseException e) {
                throw e;
            } catch (Exception e) {
                ctx.status(500).result("Failed to save schedule batch: " + e.getMessage());
                return;
            }

            ctx.status(200).result(gson.toJson(Map.of("success", true, "count", items.size()))).contentType("application/json");
        });

        // 3. 清空赛程与排班
        routes.delete("/api/events/{id}/schedule", ctx -> {
            String eventId = ctx.pathParam("id");
            String userId = ctx.attribute("userId");
            ScoutingEvent event = jdbi.withExtension(EventDao.class, dao -> dao.findById(eventId));
            if (event == null) {
                throw new io.javalin.http.NotFoundResponse("Event not found");
            }
            if (userId == null || !userId.equals(event.getHostId())) {
                throw new io.javalin.http.ForbiddenResponse("Only the event host can modify match schedule or assignments");
            }

            try {
                synchronized (DbUtil.RECORD_WRITE_LOCK) {
                    DbUtil.withDeadlockRetry(() -> jdbi.useTransaction(handle -> {
                        ScheduleDao dao = handle.attach(ScheduleDao.class);
                        dao.clearAssignmentsByEvent(eventId);
                        dao.clearSchedulesByEvent(eventId);
                    }));
                }
            } catch (Exception e) {
                ctx.status(500).result("Failed to clear schedule: " + e.getMessage());
                return;
            }
            ctx.status(200).result(gson.toJson(Map.of("success", true))).contentType("application/json");
        });

        // 4. 批量更新排班 (支持留空)
        routes.put("/api/events/{id}/assignments", ctx -> {
            String eventId = ctx.pathParam("id");
            String userId = ctx.attribute("userId");
            ScoutingEvent event = jdbi.withExtension(EventDao.class, dao -> dao.findById(eventId));
            if (event == null) {
                throw new io.javalin.http.NotFoundResponse("Event not found");
            }
            if (userId == null || !userId.equals(event.getHostId())) {
                throw new io.javalin.http.ForbiddenResponse("Only the event host can modify match schedule or assignments");
            }

            JsonObject body;
            try {
                body = gson.fromJson(ctx.body(), JsonObject.class);
            } catch (com.google.gson.JsonSyntaxException e) {
                ctx.status(400).result("Invalid JSON payload");
                return;
            }
            if (body == null || !body.has("assignments") || !body.get("assignments").isJsonArray()) {
                ctx.status(400).result("assignments array required");
                return;
            }

            JsonArray arr = body.getAsJsonArray("assignments");
            List<ScoutAssignment> list = new ArrayList<>();

            for (JsonElement el : arr) {
                if (!el.isJsonObject()) continue;
                ScoutAssignment parsed = parseAssignmentObject(eventId, el.getAsJsonObject());
                if (parsed != null) {
                    list.add(parsed);
                }
            }

            try {
                synchronized (DbUtil.RECORD_WRITE_LOCK) {
                    DbUtil.withDeadlockRetry(() -> jdbi.useTransaction(handle -> {
                        ScheduleDao dao = handle.attach(ScheduleDao.class);
                        for (ScoutAssignment a : list) {
                            a.setId(resolveSafeAssignmentPk(handle, a));
                            dao.upsertAssignment(a);
                        }
                    }));
                }
            } catch (Exception e) {
                ctx.status(500).result("Failed to update assignments: " + e.getMessage());
                return;
            }

            ctx.status(200).result(gson.toJson(Map.of("success", true, "count", list.size()))).contentType("application/json");
        });
    }

    private static String resolveSafeSchedulePk(org.jdbi.v3.core.Handle handle, MatchScheduleItem item) {
        String existingPk = handle.createQuery(
                        "SELECT id FROM match_schedules WHERE event_id = :eventId AND match_number = :m AND tournament_level = :lvl AND series = :s LIMIT 1")
                .bind("eventId", item.getEventId())
                .bind("m", item.getMatchNumber())
                .bind("lvl", item.getTournamentLevel())
                .bind("s", item.getSeries())
                .mapTo(String.class)
                .findFirst()
                .orElse(null);
        String candidate = item.getId();
        String owner = handle.createQuery("SELECT event_id FROM match_schedules WHERE id = :id LIMIT 1")
                .bind("id", candidate)
                .mapTo(String.class)
                .findFirst()
                .orElse(null);
        if (owner == null || Objects.equals(existingPk, candidate)) {
            return candidate;
        }
        if (existingPk != null) {
            return existingPk;
        }
        return buildScheduleId(item.getEventId(), item.getMatchNumber(), item.getTournamentLevel(), item.getSeries())
                + "_" + UUID.randomUUID().toString().substring(0, 8);
    }

    private static String resolveSafeAssignmentPk(org.jdbi.v3.core.Handle handle, ScoutAssignment a) {
        String existingPk = handle.createQuery(
                        "SELECT id FROM scout_assignments WHERE event_id = :eventId AND match_number = :m AND tournament_level = :lvl AND series = :s AND station = :st LIMIT 1")
                .bind("eventId", a.getEventId())
                .bind("m", a.getMatchNumber())
                .bind("lvl", a.getTournamentLevel())
                .bind("s", a.getSeries())
                .bind("st", a.getStation())
                .mapTo(String.class)
                .findFirst()
                .orElse(null);
        String candidate = a.getId();
        String owner = handle.createQuery("SELECT event_id FROM scout_assignments WHERE id = :id LIMIT 1")
                .bind("id", candidate)
                .mapTo(String.class)
                .findFirst()
                .orElse(null);
        if (owner == null || Objects.equals(existingPk, candidate)) {
            return candidate;
        }
        if (existingPk != null) {
            return existingPk;
        }
        return buildAssignmentId(a.getEventId(), a.getMatchNumber(), a.getTournamentLevel(), a.getSeries(), a.getStation())
                + "_" + UUID.randomUUID().toString().substring(0, 8);
    }

    private void initStationAssignment(org.jdbi.v3.core.Handle handle, ScheduleDao dao, String eventId, int matchNumber, String level, int series, String station, int teamNumber) {
        String tournamentLevel = normalizeTournamentLevel(level);
        int normalizedSeries = normalizeSeries(series, tournamentLevel);
        String id = buildAssignmentId(eventId, matchNumber, tournamentLevel, normalizedSeries, station);
        ScoutAssignment existing = dao.findAssignment(eventId, matchNumber, tournamentLevel, normalizedSeries, station);
        if (existing == null) {
            // 初始工位保持 scoutId 和 scoutName 为 null（永远支持留空）
            ScoutAssignment a = new ScoutAssignment(id, eventId, matchNumber, tournamentLevel, normalizedSeries, station, teamNumber, null, null);
            a.setId(resolveSafeAssignmentPk(handle, a));
            dao.upsertAssignment(a);
        } else if (existing.getTeamNumber() != teamNumber) {
            // 已有工位排班：仅更新队伍编号，严格保留原有已排班人员 scoutId 和 scoutName
            ScoutAssignment updated = new ScoutAssignment(
                    existing.getId() != null ? existing.getId() : id,
                    eventId,
                    matchNumber,
                    tournamentLevel,
                    normalizedSeries,
                    station,
                    teamNumber,
                    existing.getScoutId(),
                    existing.getScoutName()
            );
            updated.setId(resolveSafeAssignmentPk(handle, updated));
            dao.upsertAssignment(updated);
        }
    }

    private static ScoutAssignment parseAssignmentObject(String eventId, JsonObject obj) {
        int matchNumber = getIntOrDefault(obj, "matchNumber", 0);
        String station = getStrOrDefault(obj, "station", "");
        if (matchNumber <= 0 || station.isBlank()) {
            return null;
        }
        String tournamentLevel = normalizeTournamentLevel(getStrOrDefault(obj, "tournamentLevel", "QUALIFICATION"));
        int rawSeries = getIntOrDefault(obj, "series", 0);
        if (rawSeries < 0) {
            throw new io.javalin.http.BadRequestResponse("series must be >= 0");
        }
        int series = normalizeSeries(rawSeries, tournamentLevel);
        int teamNumber = getIntOrDefault(obj, "teamNumber", 0);
        String scoutId = getStrOrDefault(obj, "scoutId", null);
        String scoutName = getStrOrDefault(obj, "scoutName", null);
        if (scoutId != null && scoutId.isBlank()) scoutId = null;
        if (scoutName != null && scoutName.isBlank()) scoutName = null;

        String rawId = getStrOrDefault(obj, "id", "");
        String id = !rawId.isBlank() ? rawId : buildAssignmentId(eventId, matchNumber, tournamentLevel, series, station);
        return new ScoutAssignment(id, eventId, matchNumber, tournamentLevel, series, station, teamNumber, scoutId, scoutName);
    }

    private static String normalizeTournamentLevel(String raw) {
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
        return upper.length() <= 20 ? upper : upper.substring(0, 20);
    }

    private static int normalizeSeries(int series, String tournamentLevel) {
        if (!"PLAYOFF".equals(tournamentLevel)) {
            return 0;
        }
        return Math.max(0, series);
    }

    private static String normalizeDescription(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        return trimmed.length() <= 120 ? trimmed : trimmed.substring(0, 120);
    }

    private static String buildScheduleId(String eventId, int matchNumber, String tournamentLevel, int series) {
        if (series > 0) {
            return eventId + "_" + tournamentLevel + "_S" + series + "_" + matchNumber;
        }
        return eventId + "_" + tournamentLevel + "_" + matchNumber;
    }

    private static String buildAssignmentId(String eventId, int matchNumber, String tournamentLevel, int series, String station) {
        if (series > 0) {
            return eventId + "_" + tournamentLevel + "_S" + series + "_" + matchNumber + "_" + station;
        }
        return eventId + "_" + tournamentLevel + "_" + matchNumber + "_" + station;
    }

    private static int getIntOrDefault(JsonObject obj, String key, int fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) {
            return fallback;
        }
        JsonElement el = obj.get(key);
        if (!el.isJsonPrimitive()) {
            throw new io.javalin.http.BadRequestResponse("Invalid integer field: " + key);
        }
        try {
            return el.getAsInt();
        } catch (RuntimeException e) {
            throw new io.javalin.http.BadRequestResponse("Invalid integer field: " + key);
        }
    }

    private static boolean getBoolOrDefault(JsonObject obj, String key, boolean fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) {
            return fallback;
        }
        JsonElement el = obj.get(key);
        if (!el.isJsonPrimitive()) {
            throw new io.javalin.http.BadRequestResponse("Invalid boolean field: " + key);
        }
        if (el.getAsJsonPrimitive().isBoolean()) {
            return el.getAsBoolean();
        }
        if (el.getAsJsonPrimitive().isString()) {
            String raw = el.getAsString().trim().toLowerCase(java.util.Locale.ROOT);
            if ("true".equals(raw)) return true;
            if ("false".equals(raw)) return false;
        }
        throw new io.javalin.http.BadRequestResponse("Invalid boolean field: " + key);
    }

    private static String getStrOrDefault(JsonObject obj, String key, String fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) {
            return fallback;
        }
        JsonElement el = obj.get(key);
        if (!el.isJsonPrimitive()) {
            throw new io.javalin.http.BadRequestResponse("Invalid string field: " + key);
        }
        return el.getAsString();
    }
}
