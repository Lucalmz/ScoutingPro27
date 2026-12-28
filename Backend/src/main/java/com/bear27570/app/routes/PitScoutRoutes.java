package com.bear27570.app.routes;

import com.bear27570.app.dao.EventDao;
import com.bear27570.app.dao.PitScoutDao;
import com.bear27570.app.model.OfficialTeam;
import com.bear27570.app.model.PitScoutingRecord;
import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import io.javalin.config.RoutesConfig;
import io.javalin.http.ForbiddenResponse;
import org.jdbi.v3.core.Jdbi;

import com.bear27570.app.db.AppConfig;
import com.bear27570.app.util.DbUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.Type;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public class PitScoutRoutes {

    private static final Logger logger = LoggerFactory.getLogger(PitScoutRoutes.class);
    private final Jdbi jdbi;
    private final Gson gson;

    public PitScoutRoutes(Jdbi jdbi, Gson gson) {
        this.jdbi = jdbi;
        this.gson = gson;
    }

    public void register(RoutesConfig routes) {
        // 1. 获取赛事全部 Pit 侦察记录与官方战队名录底册
        routes.get("/api/events/{eventId}/pit-records", ctx -> {
            String eventId = ctx.pathParam("eventId");
            if (eventId.isBlank()) {
                ctx.status(400).result("Invalid eventId");
                return;
            }
            String userId = ctx.attribute("userId");
            boolean isMember = jdbi.withExtension(EventDao.class, dao -> dao.isMember(eventId, userId));
            if (!isMember) {
                throw new ForbiddenResponse("Not a member of this event");
            }

            boolean includeDeleted = "true".equalsIgnoreCase(ctx.queryParam("includeDeleted"));
            Map<String, Object> result = jdbi.withExtension(PitScoutDao.class, dao -> {
                List<PitScoutingRecord> records = includeDeleted
                        ? dao.findAllPitRecordsByEvent(eventId)
                        : dao.findActivePitRecordsByEvent(eventId);
                List<OfficialTeam> officialTeams = dao.findOfficialTeamsByEvent(eventId);
                return Map.of("records", records, "officialTeams", officialTeams);
            });

            ctx.result(gson.toJson(result)).contentType("application/json");
        });

        // 2. 提交 / 更新单条 Pit 侦察记录
        routes.post("/api/events/{eventId}/pit-records", ctx -> {
            String eventId = ctx.pathParam("eventId");
            String userId = ctx.attribute("userId");
            boolean isMember = jdbi.withExtension(EventDao.class, dao -> dao.isMember(eventId, userId));
            if (!isMember) {
                throw new ForbiddenResponse("Not a member of this event");
            }

            PitScoutingRecord record = gson.fromJson(ctx.body(), PitScoutingRecord.class);
            if (record == null) {
                ctx.status(400).result("Invalid PitScoutingRecord payload");
                return;
            }
            if (record.getTeamNumber() <= 0) {
                ctx.status(400).result("Invalid teamNumber");
                return;
            }

            if (record.getId() == null || record.getId().isBlank()) {
                record.setId(UUID.randomUUID().toString());
            }
            if (record.getScoutId() == null || record.getScoutId().isBlank()) {
                record.setScoutId(userId);
            }
            if (record.getScoutName() == null || record.getScoutName().isBlank()) {
                record.setScoutName(record.getScoutId() != null ? record.getScoutId() : userId);
            }
            record.setEventId(eventId);
            record.setCreatedAt(DbUtil.normalizeIsoTimestampToLocalSql(record.getCreatedAt()));
            record.setUpdatedAt(DbUtil.normalizeIsoTimestampToLocalSql(record.getUpdatedAt()));
            normalizePitRecord(record);

            try {
                synchronized (DbUtil.RECORD_WRITE_LOCK) {
                    DbUtil.withDeadlockRetry(() -> {
                        jdbi.useTransaction(handle -> {
                            PitScoutDao dao = handle.attach(PitScoutDao.class);
                            EventDao eventDao = handle.attach(EventDao.class);
                            boolean isHost = eventDao.isHost(eventId, userId);
                            enforcePitDeletePermission(dao, isHost, eventId, userId, record);
                            String existingEventId = dao.findEventIdByRecordId(record.getId());
                            if (existingEventId != null && !existingEventId.equals(eventId)) {
                                throw new ForbiddenResponse("Pit record ID belongs to another event");
                            }
                            if (existingEventId != null) {
                                PitScoutingRecord byTeam = dao.findPitRecordByTeam(eventId, record.getTeamNumber());
                                if (byTeam == null || !record.getId().equals(byTeam.getId())) {
                                    record.setId(UUID.randomUUID().toString());
                                }
                            }
                            dao.upsertPitRecord(record);
                        });
                    });
                }
            } catch (io.javalin.http.HttpResponseException e) {
                throw e;
            } catch (Exception e) {
                ctx.status(500).result("Save pit record failed: " + e.getMessage());
                return;
            }

            ctx.result(gson.toJson(Map.of("success", true, "record", record))).contentType("application/json");
        });

        // 3. 批量同步 Pit 侦察记录 (用于对账与重连持久化)
        routes.post("/api/events/{eventId}/pit-records/batch", ctx -> {
            String eventId = ctx.pathParam("eventId");
            String userId = ctx.attribute("userId");
            boolean isMember = jdbi.withExtension(EventDao.class, dao -> dao.isMember(eventId, userId));
            if (!isMember) {
                throw new ForbiddenResponse("Not a member of this event");
            }

            Type listType = new TypeToken<List<PitScoutingRecord>>() {}.getType();
            List<PitScoutingRecord> records = gson.fromJson(ctx.body(), listType);
            if (records == null || records.isEmpty()) {
                ctx.result(gson.toJson(Map.of("success", true, "count", 0))).contentType("application/json");
                return;
            }
            for (PitScoutingRecord r : records) {
                if (r == null || r.getTeamNumber() <= 0) {
                    ctx.status(400).result("Invalid teamNumber");
                    return;
                }
            }

            records.sort(Comparator.comparing(r -> r.getId() != null ? r.getId() : ""));
            try {
                synchronized (DbUtil.RECORD_WRITE_LOCK) {
                    DbUtil.withDeadlockRetry(() -> {
                        jdbi.useTransaction(handle -> {
                            PitScoutDao dao = handle.attach(PitScoutDao.class);
                            EventDao eventDao = handle.attach(EventDao.class);
                            boolean isHost = eventDao.isHost(eventId, userId);
                            for (PitScoutingRecord r : records) {
                                if (r.getId() == null || r.getId().isBlank()) {
                                    r.setId(UUID.randomUUID().toString());
                                }
                                if (r.getScoutId() == null || r.getScoutId().isBlank()) {
                                    r.setScoutId(userId);
                                }
                                if (r.getScoutName() == null || r.getScoutName().isBlank()) {
                                    r.setScoutName(r.getScoutId() != null ? r.getScoutId() : userId);
                                }
                                enforcePitDeletePermission(dao, isHost, eventId, userId, r);
                                String existingEventId = dao.findEventIdByRecordId(r.getId());
                                if (existingEventId != null && !existingEventId.equals(eventId)) {
                                    throw new ForbiddenResponse("Pit record ID belongs to another event");
                                }
                                if (existingEventId != null) {
                                    PitScoutingRecord byTeam = dao.findPitRecordByTeam(eventId, r.getTeamNumber());
                                    if (byTeam == null || !r.getId().equals(byTeam.getId())) {
                                        r.setId(UUID.randomUUID().toString());
                                    }
                                }
                                r.setEventId(eventId);
                                r.setCreatedAt(DbUtil.normalizeIsoTimestampToLocalSql(r.getCreatedAt()));
                                r.setUpdatedAt(DbUtil.normalizeIsoTimestampToLocalSql(r.getUpdatedAt()));
                                normalizePitRecord(r);
                                dao.upsertPitRecord(r);
                            }
                        });
                    });
                }
            } catch (io.javalin.http.HttpResponseException e) {
                throw e;
            } catch (Exception e) {
                ctx.status(500).result("Batch pit sync failed: " + e.getMessage());
                return;
            }

            ctx.result(gson.toJson(Map.of("success", true, "count", records.size()))).contentType("application/json");
        });

        // 4. 批量保存 / 同步 FTC 官方参赛战队名录底册
        routes.post("/api/events/{eventId}/official-teams/sync", ctx -> {
            String eventId = ctx.pathParam("eventId");
            String userId = ctx.attribute("userId");
            boolean isMember = jdbi.withExtension(EventDao.class, dao -> dao.isMember(eventId, userId));
            if (!isMember) {
                throw new ForbiddenResponse("Not a member of this event");
            }

            Type listType = new TypeToken<List<OfficialTeam>>() {}.getType();
            List<OfficialTeam> teams = gson.fromJson(ctx.body(), listType);
            if (teams == null || teams.isEmpty()) {
                ctx.result(gson.toJson(Map.of("success", true, "count", 0))).contentType("application/json");
                return;
            }

            teams.sort(Comparator.comparing(OfficialTeam::getTeamNumber));
            try {
                DbUtil.withDeadlockRetry(() -> {
                    jdbi.useTransaction(handle -> {
                        PitScoutDao dao = handle.attach(PitScoutDao.class);
                        for (OfficialTeam t : teams) {
                            t.setEventId(eventId);
                            dao.upsertOfficialTeam(t);
                        }
                    });
                });
            } catch (Exception e) {
                ctx.status(500).result("Official teams sync failed: " + e.getMessage());
                return;
            }

            ctx.result(gson.toJson(Map.of("success", true, "count", teams.size()))).contentType("application/json");
        });

        // 5. 单独获取官方参赛名录
        routes.get("/api/events/{eventId}/official-teams", ctx -> {
            String eventId = ctx.pathParam("eventId");
            String userId = ctx.attribute("userId");
            boolean isMember = jdbi.withExtension(EventDao.class, dao -> dao.isMember(eventId, userId));
            if (!isMember) {
                throw new ForbiddenResponse("Not a member of this event");
            }

            List<OfficialTeam> teams = jdbi.withExtension(PitScoutDao.class, dao -> dao.findOfficialTeamsByEvent(eventId));
            ctx.result(gson.toJson(teams)).contentType("application/json");
        });

        // 6. 上传展位实物特写高保真压缩图片 (WebP) 并持久化至电脑本地磁盘
        routes.post("/api/events/{eventId}/pit/photos", ctx -> {
            String eventId = ctx.pathParam("eventId");
            if (eventId.isBlank() || !eventId.matches("^[a-zA-Z0-9_\\-]+$")) {
                ctx.status(400).result("Invalid eventId");
                return;
            }
            String userId = ctx.attribute("userId");
            boolean isMember = jdbi.withExtension(EventDao.class, dao -> dao.isMember(eventId, userId));
            if (!isMember) {
                throw new ForbiddenResponse("Not a member of this event");
            }

            @SuppressWarnings("unchecked")
            Map<String, Object> body = gson.fromJson(ctx.body(), Map.class);
            if (body == null) {
                ctx.status(400).result("Invalid JSON payload");
                return;
            }

            String key = ApiRoutes.asString(body.get("key"));
            String dataUrl = ApiRoutes.asString(body.get("dataUrl"));

            if (key == null || key.isBlank() || !key.matches("^[a-zA-Z0-9_\\-]+$")) {
                ctx.status(400).result("Invalid photo key");
                return;
            }
            if (dataUrl == null || dataUrl.isBlank()) {
                ctx.status(400).result("Missing photo data");
                return;
            }

            String base64Content = dataUrl;
            int commaIdx = dataUrl.indexOf(',');
            if (commaIdx >= 0) {
                base64Content = dataUrl.substring(commaIdx + 1);
            }

            byte[] imageBytes;
            try {
                imageBytes = Base64.getDecoder().decode(base64Content.trim());
            } catch (IllegalArgumentException e) {
                ctx.status(400).result("Invalid base64 encoding");
                return;
            }

            File baseDir = new File(AppConfig.resolveBaseDataDir(), "pit_photos" + File.separator + eventId);
            if (!baseDir.exists()) {
                baseDir.mkdirs();
            }

            File targetFile = new File(baseDir, key + ".webp");
            Path basePath = baseDir.toPath().toAbsolutePath().normalize();
            Path targetPath = targetFile.toPath().toAbsolutePath().normalize();
            // 路径穿越安全防护 (Path Traversal Guard)
            if (!targetPath.startsWith(basePath)) {
                ctx.status(400).result("Illegal path traversal detected");
                return;
            }

            File tempFile = null;
            try {
                // 原子写入：先写入临时文件，再原子重命名替换，防止损坏残留
                tempFile = File.createTempFile("pit_", ".tmp", baseDir);
                Files.write(tempFile.toPath(), imageBytes);
                try {
                    Files.move(tempFile.toPath(), targetPath, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                } catch (AtomicMoveNotSupportedException e) {
                    Files.move(tempFile.toPath(), targetPath, StandardCopyOption.REPLACE_EXISTING);
                }
                tempFile = null;
            } catch (IOException e) {
                logger.error("Failed to write pit photo to disk: {}", e.getMessage(), e);
                ctx.status(500).result("Failed to save photo to disk");
                return;
            } finally {
                if (tempFile != null && tempFile.exists()) {
                    try {
                        Files.deleteIfExists(tempFile.toPath());
                    } catch (IOException ignored) {}
                }
            }

            ctx.result(gson.toJson(Map.of(
                    "success", true,
                    "key", key,
                    "url", "/api/events/" + eventId + "/pit/photos/" + key
            ))).contentType("application/json");
        });

        // 7. 流式读取磁盘展位特写图片 (支持原生 <img> 标签与强缓存)
        routes.get("/api/events/{eventId}/pit/photos/{key}", ctx -> {
            String eventId = ctx.pathParam("eventId");
            String key = ctx.pathParam("key");

            if (eventId.isBlank() || !eventId.matches("^[a-zA-Z0-9_\\-]+$") ||
                key.isBlank() || !key.matches("^[a-zA-Z0-9_\\-]+$")) {
                ctx.status(400).result("Invalid eventId or key");
                return;
            }

            File baseDir = new File(AppConfig.resolveBaseDataDir(), "pit_photos" + File.separator + eventId);
            File targetFile = new File(baseDir, key + ".webp");
            Path basePath = baseDir.toPath().toAbsolutePath().normalize();
            Path targetPath = targetFile.toPath().toAbsolutePath().normalize();

            if (!targetPath.startsWith(basePath)) {
                ctx.status(400).result("Illegal path traversal detected");
                return;
            }

            if (!targetFile.exists() || !targetFile.isFile()) {
                ctx.status(404).result("Photo not found");
                return;
            }

            try {
                long size = Files.size(targetPath);
                ctx.contentType("image/webp");
                ctx.header("Cache-Control", "public, max-age=31536000, immutable");
                ctx.header("Content-Length", String.valueOf(size));
                ctx.result(Files.newInputStream(targetPath));
            } catch (IOException e) {
                logger.error("Failed to read photo {}: {}", key, e.getMessage());
                ctx.status(500).result("Failed to read photo file");
            }
        });

        // 8. 删除废弃展位特写照片
        routes.delete("/api/events/{eventId}/pit/photos/{key}", ctx -> {
            String eventId = ctx.pathParam("eventId");
            String key = ctx.pathParam("key");

            if (eventId.isBlank() || !eventId.matches("^[a-zA-Z0-9_\\-]+$") ||
                key.isBlank() || !key.matches("^[a-zA-Z0-9_\\-]+$")) {
                ctx.status(400).result("Invalid eventId or key");
                return;
            }

            String userId = ctx.attribute("userId");
            boolean isMember = jdbi.withExtension(EventDao.class, dao -> dao.isMember(eventId, userId));
            if (!isMember) {
                throw new ForbiddenResponse("Not a member of this event");
            }

            File baseDir = new File(AppConfig.resolveBaseDataDir(), "pit_photos" + File.separator + eventId);
            File targetFile = new File(baseDir, key + ".webp");
            Path basePath = baseDir.toPath().toAbsolutePath().normalize();
            Path targetPath = targetFile.toPath().toAbsolutePath().normalize();

            if (!targetPath.startsWith(basePath)) {
                ctx.status(400).result("Illegal path traversal detected");
                return;
            }

            if (targetFile.exists() && targetFile.isFile()) {
                try {
                    Files.delete(targetPath);
                } catch (IOException e) {
                    logger.error("Failed to delete photo {}: {}", key, e.getMessage());
                    ctx.status(500).result("Failed to delete photo file");
                    return;
                }
            }
            ctx.status(200).result(gson.toJson(Map.of("success", true, "key", key))).contentType("application/json");
        });
    }

    /**
     * 规范化 Pit 展位记录字段与 BIOBUZZ 终局自述得分：
     * - 当传入结构化自述终局字段时按 BIOBUZZ 公式同步 claimedEndgameScore（并保持 claimedFlowerBottomBonus <= claimedFlowerNectars）；
     * - 未传入结构化终局字段的旧端数据保留原 claimedEndgameScore。
     */
    public static void normalizePitRecord(PitScoutingRecord record) {
        if (record == null) return;
        if (record.getDrivetrainType() == null || record.getDrivetrainType().isBlank()) {
            record.setDrivetrainType("mecanum");
        }
        if (record.getOdometryType() == null || record.getOdometryType().isBlank()) {
            record.setOdometryType("none");
        }
        if (record.getBallCompatibility() == null || record.getBallCompatibility().isBlank()) {
            record.setBallCompatibility("universal");
        }
        if (record.getLauncherType() == null) {
            record.setLauncherType("");
        }
        if (record.getFlowerMechanism() == null) {
            record.setFlowerMechanism("");
        }
        if (record.getClaimedAutoStrategy() == null) {
            record.setClaimedAutoStrategy("");
        }
        if (!Double.isFinite(record.getWeightLbs()) || record.getWeightLbs() < 0) {
            record.setWeightLbs(0.0);
        }
        if (record.getChassisSize() == null) {
            record.setChassisSize("");
        } else {
            String trimmedChassisSize = record.getChassisSize().trim();
            record.setChassisSize(trimmedChassisSize.length() > 64 ? trimmedChassisSize.substring(0, 64) : trimmedChassisSize);
        }

        int nectars = Math.max(0, Math.min(8, record.getClaimedFlowerNectars()));
        int bottomBonus = Math.max(0, Math.min(4, Math.min(nectars, record.getClaimedFlowerBottomBonus())));
        int pollens = Math.max(0, record.getClaimedFlowerPollens());
        int garden = Math.max(0, record.getClaimedGardenBalls());

        record.setClaimedFlowerNectars(nectars);
        record.setClaimedFlowerBottomBonus(bottomBonus);
        record.setClaimedFlowerPollens(pollens);
        record.setClaimedGardenBalls(garden);

        int auto = Math.max(0, record.getClaimedAutoScore());
        int teleop = Math.max(0, record.getClaimedTeleopScore());
        record.setClaimedAutoScore(auto);
        record.setClaimedTeleopScore(teleop);
        record.setClaimedTeleopCycles(Math.max(0, record.getClaimedTeleopCycles()));

        int originalEndgame = record.getClaimedEndgameScore();
        int structuredEndgame = (record.isClaimedTeleopPark() ? 5 : 0)
                + (nectars * 2)
                + (bottomBonus * 5)
                + (pollens * 2)
                + garden;

        boolean hasStructuredEndgame = record.isClaimedTeleopPark()
                || nectars > 0
                || bottomBonus > 0
                || pollens > 0
                || garden > 0;

        if (hasStructuredEndgame) {
            record.setClaimedEndgameScore(structuredEndgame);
        } else if (originalEndgame < 0) {
            record.setClaimedEndgameScore(0);
        }

        int effectiveEndgame = record.getClaimedEndgameScore();
        int originalTotal = record.getClaimedTotalScore();
        int componentSum = auto + teleop + effectiveEndgame;
        if (originalTotal <= 0 && componentSum > 0) {
            record.setClaimedTotalScore(componentSum);
        } else if (hasStructuredEndgame && originalEndgame != effectiveEndgame
                && (originalTotal == auto + teleop + originalEndgame)) {
            record.setClaimedTotalScore(componentSum);
        } else if (originalTotal > 0 && componentSum > originalTotal) {
            record.setClaimedTotalScore(componentSum);
        } else if (originalTotal < 0) {
            record.setClaimedTotalScore(0);
        }
    }

    // Why: mirrors CrdtProjectionService.sanitizeNonHostPitDeletes and recordSignature.ts so REST
    // single/batch upserts cannot bypass author/Host soft-delete protection.
    private static void enforcePitDeletePermission(
            PitScoutDao dao,
            boolean isHost,
            String eventId,
            String userId,
            PitScoutingRecord incoming
    ) {
        if (!incoming.isDeleted() || isHost) {
            return;
        }
        PitScoutingRecord existingByTeam = dao.findPitRecordByTeam(eventId, incoming.getTeamNumber());
        if (existingByTeam != null
                && existingByTeam.getScoutId() != null
                && !existingByTeam.getScoutId().isBlank()
                && !existingByTeam.getScoutId().equals(userId)) {
            throw new ForbiddenResponse("Only the pit record author or event host can delete this pit record");
        }
    }
}
