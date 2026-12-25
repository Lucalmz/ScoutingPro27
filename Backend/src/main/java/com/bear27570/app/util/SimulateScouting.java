package com.bear27570.app.util;

import com.bear27570.app.db.AppConfig;
import com.bear27570.app.db.JdbiConfig;
import com.bear27570.app.db.UserDeterministicIdMigrator;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import org.flywaydb.core.Flyway;
import org.jdbi.v3.core.Jdbi;
import org.mindrot.jbcrypt.BCrypt;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.util.*;

public class SimulateScouting {

    public static final String DEFAULT_EVENT_CODE = "CNHAQ1";
    public static final int DEFAULT_SEASON_YEAR = 2026;

    public static void main(String[] args) {
        runSimulation(args, new FtcApiClient());
    }

    /**
     * Testable entry point allowing mock FtcApiClient injection without public internet calls.
     */
    public static void runSimulation(String[] args, FtcApiClient ftcApiClient) {
        String eventCode = DEFAULT_EVENT_CODE;
        int seasonYear = DEFAULT_SEASON_YEAR;
        boolean forceProduction = false;
        boolean offline = false;

        if (args != null) {
            for (String arg : args) {
                if (arg == null) continue;
                String trimmed = arg.trim();
                if ("--force-production".equalsIgnoreCase(trimmed) ||
                        "--force-production-i-know-what-i-am-doing".equalsIgnoreCase(trimmed)) {
                    forceProduction = true;
                } else if ("--offline".equalsIgnoreCase(trimmed)) {
                    offline = true;
                } else if (trimmed.startsWith("--season=")) {
                    try {
                        seasonYear = Integer.parseInt(trimmed.substring("--season=".length()).trim());
                    } catch (NumberFormatException ignored) {
                    }
                } else if (!trimmed.startsWith("--") && !trimmed.isEmpty()) {
                    eventCode = trimmed.toUpperCase(Locale.ROOT);
                }
            }
        }

        final String finalEventCode = eventCode;
        final int finalSeasonYear = seasonYear;
        final boolean isSyntheticCode = "BIOBUZZ26".equalsIgnoreCase(finalEventCode)
                || "SYNTHETIC".equalsIgnoreCase(finalEventCode);
        final Integer boundFtcYear = isSyntheticCode ? null : finalSeasonYear;
        final String boundFtcEventCode = isSyntheticCode ? null : finalEventCode;

        String dbUrl = JdbiConfig.resolveAppDbUrl();
        boolean isProdDb = AppConfig.isProd() || dbUrl.contains(".scoutingpro27");

        System.out.println("==================================================================");
        System.out.println("  ScoutingPro27 2026 BIOBUZZ 数据模拟生成器 (SimulateScouting)");
        System.out.println("  目标环境    : " + AppConfig.getEnvironment());
        System.out.println("  目标数据库  : " + dbUrl);
        System.out.println("  目标赛事代码: " + finalEventCode + " (赛季: " + finalSeasonYear
                + (boundFtcEventCode != null ? ", 绑定 FTC 官方代码" : ", 纯本地离线") + ")");
        System.out.println("==================================================================");

        // 生产环境安全熔断：防止误将 Mock 数据与全量清空操作作用于真实生产数据库
        if (isProdDb && !forceProduction) {
            System.err.println("!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!");
            System.err.println("【FATAL SAFETY ERROR】SimulateScouting 拒绝向生产环境写入 Mock 数据！");
            System.err.println("当前解析目标数据库: " + dbUrl);
            System.err.println("当前检测环境: " + AppConfig.getEnvironment());
            System.err.println("若确实需要向生产环境写入 Mock 数据，必须显式附加参数: --force-production");
            System.err.println("!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!");
            throw new IllegalStateException("SimulateScouting blocked: Refusing to wipe/mock production database: " + dbUrl);
        }

        System.out.println("正在连接数据库并执行 Flyway 迁移: " + dbUrl);
        DataSource dataSource = JdbiConfig.getOrCreateDataSource(dbUrl, "sa", "");
        Flyway flyway = Flyway.configure()
                .dataSource(dataSource)
                .locations("classpath:db")
                .cleanDisabled(false)
                .load();
        flyway.repair();
        flyway.migrate();

        Jdbi jdbi = JdbiConfig.create(dataSource);
        com.bear27570.app.routes.AiRoutes.ensureAiCopilotSchema(jdbi);
        com.bear27570.app.service.CrdtProjectionService.ensureCrdtSchema(jdbi);

        // 执行用户确定性 ID 迁移与重名归并，确保底层用户模型架构大一统
        UserDeterministicIdMigrator.migrate(jdbi);
        // 先升级历史非法/6位旧邀请码，确保后续保留校验与冲突检测基于 V2 规范
        com.bear27570.app.db.LegacyInviteCodeUpgrader.migrate(jdbi);

        try {
            JsonArray matches = null;
            JsonArray teams = null;
            boolean usedOfficialApi = false;

            if (!isSyntheticCode && !offline && ftcApiClient != null) {
                System.out.println("正在从 FTC 官方 API 拉取 " + finalSeasonYear + " " + finalEventCode + " 战队与赛程信息...");
                try {
                    JsonArray fetchedTeams = ftcApiClient.fetchNormalizedTeams(finalSeasonYear, finalEventCode);
                    JsonArray fetchedMatches = ftcApiClient.fetchNormalizedMatches(finalSeasonYear, finalEventCode, null);
                    if ((fetchedTeams != null && !fetchedTeams.isEmpty())
                            || (fetchedMatches != null && !fetchedMatches.isEmpty())) {
                        matches = fetchedMatches != null ? fetchedMatches : new JsonArray();
                        teams = mergeTeamsFromMatches(fetchedTeams, matches);
                        usedOfficialApi = true;
                        System.out.println("成功获取官网信息: " + teams.size() + " 支战队, " + matches.size() + " 场比赛。");
                    } else {
                        System.out.println("[WARN] 官方 API 返回空数据集，回退至本地 BIOBUZZ 合成仿真数据。");
                    }
                } catch (Exception fetchEx) {
                    System.out.println("[WARN] 拉取 FTC 官方信息失败 (" + fetchEx.getMessage() + ")，回退至本地 BIOBUZZ 合成仿真数据。");
                }
            }

            if (matches == null || teams == null) {
                System.out.println("正在生成 2026 BIOBUZZ 本地合成仿真数据...");
                matches = FtcApiClient.generateSyntheticBiobuzzMatches();
                teams = FtcApiClient.generateSyntheticBiobuzzTeams();
            }

            final JsonArray finalMatches = matches;
            final JsonArray finalTeams = teams;
            final boolean finalUsedOfficialApi = usedOfficialApi;

            final String eventId = "EVENT_" + finalEventCode;
            final String inviteCodeSeed = isSyntheticCode ? "BUZZ26" : finalEventCode;
            final String eventName;
            if ("CNHAQ1".equalsIgnoreCase(finalEventCode)) {
                eventName = "杭州一资格赛 (CNHAQ1 仿真)";
            } else if (isSyntheticCode) {
                eventName = finalSeasonYear + " " + finalEventCode + " 锦标赛 (仿真测试)";
            } else {
                eventName = finalSeasonYear + " " + finalEventCode + " 仿真赛";
            }

            final String defaultPasswordHash = BCrypt.hashpw("123456", BCrypt.gensalt());
            final String hostUsername = "Lucalmz";
            final String hId = UserUtil.generateDeterministicUserId(hostUsername);
            final String[] scouterIds = new String[4];

            // Precompute team performance priors from official match scores so Pit claims & match records mirror official data
            final Map<Integer, Double> teamStrengthPrior = computeTeamStrengthPriors(finalMatches);

            System.out.println("正在初始化 Host [Lucalmz] 和 4 名 Scouter 账号 (确定性 ID 规范)...");
            jdbi.useTransaction(handle -> {
                ensureUserWithoutOverwritingPassword(handle, hId, hostUsername, defaultPasswordHash);

                for (int i = 0; i < 4; i++) {
                    String sName = "Scouter " + (char) ('A' + i);
                    String sId = UserUtil.generateDeterministicUserId(sName);
                    scouterIds[i] = sId;
                    ensureUserWithoutOverwritingPassword(handle, sId, sName, defaultPasswordHash);
                }

                String inviteCode = resolveEventInviteCode(handle, eventId, inviteCodeSeed);

                System.out.println("正在创建仿真赛事: " + eventName + " (InviteCode: " + inviteCode
                        + (boundFtcEventCode != null ? ", 绑定 FTC: " + boundFtcYear + "/" + boundFtcEventCode : ", 未绑定 FTC API") + ")...");
                handle.execute(
                        "MERGE INTO events (id, name, invite_code, host_id, ftc_year, ftc_event_code) KEY(id) VALUES (?, ?, ?, ?, ?, ?)",
                        eventId, eventName, inviteCode, hId, boundFtcYear, boundFtcEventCode
                );

                // 清理该赛事的旧数据（含 CRDT 快照与旧成员关联）以支持完全幂等重置，避免旧 UUID 与新仿真数据混成冲突
                handle.execute("DELETE FROM event_crdt_state WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM event_users WHERE event_id = ?", eventId);
                handle.execute("MERGE INTO event_users (event_id, user_id) KEY(event_id, user_id) VALUES (?, ?)", eventId, hId);
                for (int i = 0; i < 4; i++) {
                    handle.execute("MERGE INTO event_users (event_id, user_id) KEY(event_id, user_id) VALUES (?, ?)", eventId, scouterIds[i]);
                }

                handle.execute("DELETE FROM scouting_records WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM pit_scouting_records WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM match_schedules WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM scout_assignments WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM team_tags WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM banned_teams WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM ai_chat_sessions WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM ai_chat_threads WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM event_official_teams WHERE event_id = ?", eventId);
                handle.execute("DELETE FROM event_custom_fields WHERE event_id = ?", eventId);

                // 1. 插入官方战队缓存
                System.out.println("正在写入 " + finalTeams.size() + " 支官方参赛战队...");
                for (JsonElement tElem : finalTeams) {
                    JsonObject t = tElem.getAsJsonObject();
                    handle.execute("""
                        INSERT INTO event_official_teams (event_id, team_number, name_full, robot_name, city, country, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                    """, eventId, t.get("teamNumber").getAsInt(), getStr(t, "nameFull", "Team " + t.get("teamNumber").getAsInt()),
                            getStr(t, "robotName", ""), getStr(t, "city", ""), getStr(t, "country", ""));
                }

                // 1b. 插入 2026 BIOBUZZ 自定义字段规范 (V5 架构对齐: Match & Pit)
                System.out.println("正在为赛事生成 2026 BIOBUZZ 自定义字段规范 (Match & Pit)...");
                handle.execute("""
                    INSERT INTO event_custom_fields (id, event_id, target, phase, name, field_key, field_type, min_val, max_val, step_val, unit, order_seq, is_active)
                    VALUES (?, ?, 'MATCH', 'teleop', '卡球次数', 'intake_jam', 'number', 0, 10, 1, '次', 1, TRUE)
                """, deterministicId("cf:" + eventId + ":MATCH:intake_jam"), eventId);

                handle.execute("""
                    INSERT INTO event_custom_fields (id, event_id, target, phase, name, field_key, field_type, options_json, order_seq, is_active)
                    VALUES (?, ?, 'MATCH', 'teleop', '飞手抗压', 'driver_pressure', 'select', ?, 2, TRUE)
                """, deterministicId("cf:" + eventId + ":MATCH:driver_pressure"), eventId, "[{\"label\":\"沉着冷静\",\"value\":\"calm\"},{\"label\":\"略有慌乱\",\"value\":\"nervous\"},{\"label\":\"严重失常\",\"value\":\"panicked\"}]");

                handle.execute("""
                    INSERT INTO event_custom_fields (id, event_id, target, phase, name, field_key, field_type, min_val, max_val, step_val, order_seq, is_active)
                    VALUES (?, ?, 'MATCH', 'overall', '防守表现', 'defense_rating', 'level', 1, 5, 1, 3, TRUE)
                """, deterministicId("cf:" + eventId + ":MATCH:defense_rating"), eventId);

                handle.execute("""
                    INSERT INTO event_custom_fields (id, event_id, target, phase, name, field_key, field_type, options_json, order_seq, is_active)
                    VALUES (?, ?, 'PIT', 'hardware', '吸球速率', 'intake_speed', 'select', ?, 1, TRUE)
                """, deterministicId("cf:" + eventId + ":PIT:intake_speed"), eventId, "[{\"label\":\"瞬吸(<0.5s)\",\"value\":\"instant\"},{\"label\":\"顺畅(0.5~1s)\",\"value\":\"smooth\"},{\"label\":\"较慢(>1s)\",\"value\":\"slow\"}]");

                handle.execute("""
                    INSERT INTO event_custom_fields (id, event_id, target, phase, name, field_key, field_type, options_json, order_seq, is_active)
                    VALUES (?, ?, 'PIT', 'strategy', '自主寻路方案', 'auto_pathing', 'select', ?, 2, TRUE)
                """, deterministicId("cf:" + eventId + ":PIT:auto_pathing"), eventId, "[{\"label\":\"纯里程计\",\"value\":\"pure_odom\"},{\"label\":\"视觉+里程计融合\",\"value\":\"vision_fusion\"},{\"label\":\"按时间硬走\",\"value\":\"time_based\"}]");

                // 2. 插入赛程与侦察任务分配 (支持 QUALIFICATION & PLAYOFF, series & description, 过滤替补 onField=false)
                System.out.println("正在生成 " + finalMatches.size() + " 场赛程与工位分配...");
                int qualScheduleCount = 0;
                int playoffScheduleCount = 0;
                for (JsonElement mElem : finalMatches) {
                    JsonObject m = mElem.getAsJsonObject();
                    int matchNum = getInt(m, "matchNum", 0);
                    if (matchNum <= 0) continue;
                    String level = normalizeLevel(getStr(m, "tournamentLevel", "QUALIFICATION"));
                    int series = "PLAYOFF".equals(level) ? Math.max(0, getInt(m, "series", 0)) : 0;
                    String description = m.has("description") && !m.get("description").isJsonNull()
                            ? m.get("description").getAsString()
                            : null;

                    int[] starters = pickAllianceStarters(m.getAsJsonArray("teams"));
                    int red1 = starters[0];
                    int red2 = starters[1];
                    int blue1 = starters[2];
                    int blue2 = starters[3];

                    handle.execute("""
                        MERGE INTO match_schedules (id, event_id, match_number, tournament_level, series, description, red1, red2, blue1, blue2)
                        KEY(id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, deterministicId("sched:" + eventId + ":" + level + ":" + series + ":" + matchNum), eventId, matchNum, level, series, description, red1, red2, blue1, blue2);

                    if ("PLAYOFF".equals(level)) playoffScheduleCount++;
                    else qualScheduleCount++;

                    String[] stations = {"red1", "red2", "blue1", "blue2"};
                    for (int s = 0; s < 4; s++) {
                        int stTeam = starters[s];
                        if (stTeam <= 0) continue;
                        handle.execute("""
                            MERGE INTO scout_assignments (id, event_id, match_number, tournament_level, series, station, team_number, scout_id, scout_name)
                            KEY(id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """, deterministicId("assign:" + eventId + ":" + level + ":" + series + ":" + matchNum + ":" + stations[s]), eventId, matchNum, level, series, stations[s], stTeam, scouterIds[s], "Scouter " + (char) ('A' + s));
                    }
                }

                // 3. 生成所有参赛队伍的 BIOBUZZ 展位侦察记录 (依据官方表现校准自述能力)
                System.out.println("正在生成 " + finalTeams.size() + " 支战队的 2026 BIOBUZZ 展位硬件构型与自述数据...");
                Random rng = new Random(42);
                Random traitRng = new Random(1337L);
                String[] compatibilities = {"universal", "sorting", "pollen_only"};
                String[] launcherTypes = {"差速双飞轮", "单飞轮抛射", "曲面滑轨", "弹簧敲击"};
                String[] flowerMechanisms = {"垂直级联高抬升", "仰角抛射", "摆臂直投", "无"};
                String[] chassisSizes = {"紧凑小车 (≤15\")", "标准中型 (16\"-17\")", "宽体大车 (~18\")"};
                String[] drivetrains = {"swerve", "mecanum", "tank"};
                String[] odometries = {"pinpoint", "sparkfun_otos", "three_wheel", "two_wheel", "none"};
                Map<Integer, TeamPitTraits> teamTraitsByNumber = new HashMap<>();

                for (JsonElement tElem : finalTeams) {
                    JsonObject t = tElem.getAsJsonObject();
                    int teamNum = t.get("teamNumber").getAsInt();
                    String compat = teamNum == 27570 ? "universal" : compatibilities[rng.nextInt(compatibilities.length)];
                    boolean hasSensor = !compat.equals("pollen_only") && rng.nextBoolean();
                    if (teamNum == 27570) hasSensor = true;

                    String launcher = launcherTypes[rng.nextInt(launcherTypes.length)];
                    String flower = teamNum == 27570 ? "垂直级联高抬升" : flowerMechanisms[rng.nextInt(flowerMechanisms.length)];
                    String dt = drivetrains[rng.nextInt(drivetrains.length)];
                    String odom = odometries[rng.nextInt(odometries.length)];
                    double weight = 32.0 + rng.nextInt(12) + (rng.nextInt(10) / 10.0);
                    String chassisSize = teamNum == 27570 ? "标准中型 (16\"-17\")" : chassisSizes[traitRng.nextInt(chassisSizes.length)];
                    boolean hasDescoreMech = (teamNum == 27570) || (rng.nextInt(10) < 4);
                    boolean hasApriltagVision = (teamNum == 27570) || (rng.nextInt(10) < 6);
                    TeamPitTraits traits = new TeamPitTraits(compat, flower, hasDescoreMech);
                    teamTraitsByNumber.put(teamNum, traits);

                    double priorPts = teamStrengthPrior.getOrDefault(teamNum, 55.0);
                    double bragMultiplier = 1.08 + (rng.nextInt(18) / 100.0); // 1.08x ~ 1.25x slight optimistic claim
                    int claimedTargetTotal = Math.max(24, (int) Math.round(priorPts * bragMultiplier));

                    int claimedAuto = Math.min(28, Math.max(6, (int) Math.round(claimedTargetTotal * 0.22)));
                    boolean claimedTeleopPark = (teamNum == 27570) || (rng.nextInt(10) < 8);
                    int claimedFlowerNectars = traits.canScoreNectar() ? (1 + rng.nextInt(3)) : 0;
                    int claimedFlowerBottomBonus = (traits.canScoreNectar() && claimedFlowerNectars > 0)
                            ? rng.nextInt(Math.min(2, claimedFlowerNectars) + 1) : 0;
                    int claimedFlowerPollens = traits.canScorePollen() ? rng.nextInt(5) : 0;
                    int claimedGardenBalls = rng.nextInt(5);
                    int claimedEndgame = (claimedTeleopPark ? 5 : 0)
                            + (claimedFlowerNectars * 2)
                            + (claimedFlowerBottomBonus * 5)
                            + (claimedFlowerPollens * 2)
                            + claimedGardenBalls;
                    int remainingForTeleop = Math.max(12, claimedTargetTotal - claimedAuto - claimedEndgame);
                    int claimedCycles = Math.max(3, Math.min(12, (int) Math.round(remainingForTeleop / 6.0)));
                    int claimedTeleop = Math.max(12, (remainingForTeleop / 2) * 2);
                    int claimedTotal = claimedAuto + claimedTeleop + claimedEndgame;
                    String strategy = teamNum == 27570 ? "预载进球+花园两球+快速停泊" : "预载直射 + 地面摄入 + 花朵/停泊";

                    int pitScoutIdx = rng.nextInt(4);
                    String pitScoutId = scouterIds[pitScoutIdx];
                    String pitScoutName = "Scouter " + (char) ('A' + pitScoutIdx);

                    JsonObject pitRawJson = new JsonObject();
                    pitRawJson.addProperty("teamNumber", teamNum);
                    pitRawJson.addProperty("robotName", getStr(t, "robotName", ""));
                    pitRawJson.addProperty("drivetrainType", dt);
                    pitRawJson.addProperty("weightLbs", weight);
                    pitRawJson.addProperty("chassisSize", chassisSize);
                    pitRawJson.addProperty("odometryType", odom);
                    pitRawJson.addProperty("ballCompatibility", compat);
                    pitRawJson.addProperty("launcherType", launcher);
                    pitRawJson.addProperty("flowerMechanism", flower);
                    pitRawJson.addProperty("hasColorSensor", hasSensor);
                    pitRawJson.addProperty("hasDescoreMech", hasDescoreMech);
                    pitRawJson.addProperty("hasApriltagVision", hasApriltagVision);
                    pitRawJson.addProperty("claimedAutoStrategy", strategy);
                    pitRawJson.addProperty("claimedTeleopCycles", claimedCycles);
                    pitRawJson.addProperty("claimedTeleopPark", claimedTeleopPark);
                    pitRawJson.addProperty("claimedFlowerNectars", claimedFlowerNectars);
                    pitRawJson.addProperty("claimedFlowerBottomBonus", claimedFlowerBottomBonus);
                    pitRawJson.addProperty("claimedFlowerPollens", claimedFlowerPollens);
                    pitRawJson.addProperty("claimedGardenBalls", claimedGardenBalls);
                    pitRawJson.addProperty("claimedEndgameScore", claimedEndgame);
                    pitRawJson.addProperty("claimedAutoScore", claimedAuto);
                    pitRawJson.addProperty("claimedTeleopScore", claimedTeleop);
                    pitRawJson.addProperty("claimedTotalScore", claimedTotal);

                    JsonObject pitCustomFields = new JsonObject();
                    String[] intakeSpeeds = {"instant", "smooth", "slow"};
                    String[] pathings = {"pure_odom", "vision_fusion", "time_based"};
                    pitCustomFields.addProperty("intake_speed", intakeSpeeds[rng.nextInt(intakeSpeeds.length)]);
                    pitCustomFields.addProperty("auto_pathing", pathings[rng.nextInt(pathings.length)]);
                    pitRawJson.add("customFields", pitCustomFields);

                    handle.createUpdate("""
                        INSERT INTO pit_scouting_records (
                            id, event_id, team_number, scout_id, scout_name, robot_name,
                            drivetrain_type, weight_lbs, chassis_size, odometry_type,
                            ball_compatibility, launcher_type, flower_mechanism, has_color_sensor,
                            has_descore_mech, has_apriltag_vision,
                            claimed_auto_strategy, claimed_teleop_cycles,
                            claimed_teleop_park, claimed_flower_nectars, claimed_flower_bottom_bonus, claimed_flower_pollens, claimed_garden_balls,
                            claimed_endgame_score,
                            claimed_auto_score, claimed_teleop_score, claimed_total_score,
                            photo_keys, version, is_deleted, raw_data, created_at, updated_at
                        ) VALUES (
                            ?, ?, ?, ?, ?, ?,
                            ?, ?, ?, ?,
                            ?, ?, ?, ?,
                            ?, ?,
                            ?, ?,
                            ?, ?, ?, ?, ?,
                            ?,
                            ?, ?, ?,
                            '[]', 1, FALSE, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                        )
                    """)
                    .bind(0, deterministicId("pit:" + eventId + ":" + teamNum))
                    .bind(1, eventId)
                    .bind(2, teamNum)
                    .bind(3, pitScoutId)
                    .bind(4, pitScoutName)
                    .bind(5, getStr(t, "robotName", ""))
                    .bind(6, dt)
                    .bind(7, weight)
                    .bind(8, chassisSize)
                    .bind(9, odom)
                    .bind(10, compat)
                    .bind(11, launcher)
                    .bind(12, flower)
                    .bind(13, hasSensor)
                    .bind(14, hasDescoreMech)
                    .bind(15, hasApriltagVision)
                    .bind(16, strategy)
                    .bind(17, claimedCycles)
                    .bind(18, claimedTeleopPark)
                    .bind(19, claimedFlowerNectars)
                    .bind(20, claimedFlowerBottomBonus)
                    .bind(21, claimedFlowerPollens)
                    .bind(22, claimedGardenBalls)
                    .bind(23, claimedEndgame)
                    .bind(24, claimedAuto)
                    .bind(25, claimedTeleop)
                    .bind(26, claimedTotal)
                    .bind(27, pitRawJson.toString())
                    .execute();
                }

                // 4. 基于官方比赛净得分拆解生成每场出战队伍的打分记录 (跳过未出分赛程 scores === null)
                System.out.println("正在依据官方比赛结果生成 2026 BIOBUZZ 侦察打分记录...");
                Random tsRng = new Random(2026042L);
                int recordCount = 0;
                int globalScoutIndex = 0;

                for (JsonElement matchElement : finalMatches) {
                    JsonObject match = matchElement.getAsJsonObject();
                    if (!match.has("scores") || match.get("scores").isJsonNull() || !match.get("scores").isJsonObject()) {
                        continue; // Skip unplayed matches
                    }
                    JsonObject scoresObj = match.getAsJsonObject("scores");
                    int matchNum = getInt(match, "matchNum", 0);
                    if (matchNum <= 0) continue;
                    String level = normalizeLevel(getStr(match, "tournamentLevel", "QUALIFICATION"));
                    int series = "PLAYOFF".equals(level) ? Math.max(0, getInt(match, "series", 0)) : 0;

                    int redNet = getAllianceNetScore(scoresObj, "red");
                    int blueNet = getAllianceNetScore(scoresObj, "blue");

                    int[] starters = pickAllianceStarters(match.getAsJsonArray("teams"));
                    int[] redPair = {starters[0], starters[1]};
                    int[] bluePair = {starters[2], starters[3]};

                    for (int allianceIdx = 0; allianceIdx < 2; allianceIdx++) {
                        String allianceColor = allianceIdx == 0 ? "red" : "blue";
                        int allianceNet = allianceIdx == 0 ? redNet : blueNet;
                        int[] pair = allianceIdx == 0 ? redPair : bluePair;

                        boolean broken0 = rng.nextInt(20) == 0;
                        boolean broken1 = !broken0 && (rng.nextInt(20) == 0);
                        int[] targets = splitAlliancePoints(pair[0], pair[1], allianceNet, broken0, broken1, teamStrengthPrior, rng);

                        for (int slot = 0; slot < 2; slot++) {
                            int teamNumber = pair[slot];
                            if (teamNumber <= 0) continue;
                            boolean isBroken = slot == 0 ? broken0 : broken1;
                            int targetPts = targets[slot];

                            TeamPitTraits traits = teamTraitsByNumber.getOrDefault(
                                    teamNumber,
                                    new TeamPitTraits("universal", "垂直级联高抬升", false)
                            );

                            int sIndex = globalScoutIndex % 4;
                            String scouterId = scouterIds[sIndex];
                            String scouterName = "Scouter " + (char) ('A' + sIndex);
                            globalScoutIndex++;

                            GeneratedMatchBreakdown breakdown = generateMatchBreakdownFromTarget(
                                    targetPts, isBroken, traits, matchNum, teamNumber, rng, tsRng
                            );

                            JsonObject rawJson = new JsonObject();
                            rawJson.addProperty("matchNumber", matchNum);
                            rawJson.addProperty("tournamentLevel", level);
                            if ("PLAYOFF".equals(level) && series > 0) {
                                rawJson.addProperty("matchSeries", series);
                            }
                            rawJson.addProperty("teamNumber", teamNumber);
                            rawJson.addProperty("allianceColor", allianceColor);
                            rawJson.addProperty("autoLeave", breakdown.autoLeave);
                            rawJson.addProperty("autoBalls", breakdown.autoBalls);
                            rawJson.addProperty("autoPreload", breakdown.autoBalls > 0);
                            rawJson.addProperty("autoSecondary", !isBroken && breakdown.autoBalls > 1);
                            rawJson.addProperty("autoPark", breakdown.autoPark);

                            JsonArray autoCyclesArr = new JsonArray();
                            JsonArray autoMissedCyclesArr = new JsonArray();
                            if (breakdown.autoBalls > 0) {
                                autoCyclesArr.add(breakdown.autoBalls);
                                autoMissedCyclesArr.add(0);
                            }
                            rawJson.add("autoCycles", autoCyclesArr);
                            rawJson.add("autoMissedCycles", autoMissedCyclesArr);

                            rawJson.add("teleopCycles", breakdown.cyclesArr);
                            rawJson.add("teleopMissedCycles", breakdown.teleopMissedArr);
                            rawJson.add("teleopCycleTimestamps", breakdown.cycleTimestampsArr);
                            if (breakdown.predictCycleTimeSec != null) {
                                rawJson.addProperty("predictCycleTimeSec", breakdown.predictCycleTimeSec);
                            } else {
                                rawJson.add("predictCycleTimeSec", JsonNull.INSTANCE);
                            }

                            rawJson.addProperty("teleopPark", breakdown.teleopPark);
                            rawJson.addProperty("flowerNectars", breakdown.flowerNectars);
                            rawJson.addProperty("flowerBottomBonusCount", breakdown.flowerBottomBonusCount);
                            rawJson.addProperty("flowerPollens", breakdown.flowerPollens);
                            rawJson.addProperty("gardenBalls", breakdown.gardenBalls);
                            rawJson.addProperty("flowerDescore", breakdown.flowerDescore);
                            rawJson.addProperty("g410EarlyFlowerFoul", breakdown.g410EarlyFlowerFoul);
                            rawJson.addProperty("flowerPlaced", breakdown.flowerNectars > 0);
                            rawJson.addProperty("flowerBottomBonus", breakdown.flowerBottomBonusCount > 0);
                            rawJson.addProperty("isBroken", isBroken);

                            JsonObject matchCustomFields = new JsonObject();
                            matchCustomFields.addProperty("intake_jam", isBroken ? 2 + rng.nextInt(3) : (rng.nextInt(5) == 0 ? 1 : 0));
                            String[] pressures = {"calm", "nervous", "panicked"};
                            matchCustomFields.addProperty("driver_pressure", pressures[rng.nextInt(pressures.length)]);
                            matchCustomFields.addProperty("defense_rating", 1 + rng.nextInt(5));
                            rawJson.add("customFields", matchCustomFields);

                            String badgePrefix = "PLAYOFF".equals(level)
                                    ? (series > 0 ? "P" + series + "-" + matchNum : "P" + matchNum)
                                    : "Q" + matchNum;

                            handle.createUpdate("""
                                MERGE INTO scouting_records (
                                    id, event_id, scout_id, scout_name,
                                    match_number, team_number,
                                    auto_score, teleop_score, endgame_score, total_score,
                                    notes, raw_data, sync_status, is_broken, is_deleted,
                                    created_at, updated_at, version
                                ) KEY(id) VALUES (
                                    ?, ?, ?, ?,
                                    ?, ?,
                                    ?, ?, ?, ?,
                                    ?, ?, 'SYNCED', ?, FALSE,
                                    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 1
                                )
                            """)
                            .bind(0, deterministicId("rec:" + eventId + ":" + level + ":" + series + ":" + matchNum + ":" + teamNumber))
                            .bind(1, eventId)
                            .bind(2, scouterId)
                            .bind(3, scouterName)
                            .bind(4, matchNum)
                            .bind(5, teamNumber)
                            .bind(6, breakdown.autoScore)
                            .bind(7, breakdown.teleopScore)
                            .bind(8, breakdown.endgameScore)
                            .bind(9, breakdown.totalScore)
                            .bind(10, "2026 BIOBUZZ " + badgePrefix + " 现场打分 (轮次: " + breakdown.cycleCount + ", 出球: " + breakdown.totalBalls + ")")
                            .bind(11, rawJson.toString())
                            .bind(12, isBroken)
                            .execute();

                            recordCount++;
                        }
                    }
                }

                // 5. 生成队伍战术观察标签（包含 5 种预置违规纪律标签与自选标签）
                System.out.println("正在为战队生成 2026 BIOBUZZ 预置与战术观察标签...");
                int totalTagCount = 0;
                String[] presetDisciplineTags = {
                    "#易超持", "#控制对方大球", "#提前塞大球进花", "#暴力冲撞别车", "#人玩易违规"
                };
                String[] generalObservationTags = {
                    "极速循环", "底盘稳健", "双飞轮高命中", "放花利索", "大球吞吐顺畅",
                    "麦轮敏捷", "双小球连射", "swerve_drive", "fast_cycle", "pollen_sniper"
                };
                String[] colorPalette = {"green", "blue", "purple", "orange", "red", "yellow", "gray"};

                for (JsonElement tElem : finalTeams) {
                    int teamNum = tElem.getAsJsonObject().get("teamNumber").getAsInt();
                    List<String> teamTagPool = new ArrayList<>();
                    if (rng.nextBoolean()) {
                        teamTagPool.add(presetDisciplineTags[rng.nextInt(presetDisciplineTags.length)]);
                    }
                    int genCount = 1 + rng.nextInt(3);
                    for (int g = 0; g < genCount; g++) {
                        String gTag = generalObservationTags[rng.nextInt(generalObservationTags.length)];
                        if (!teamTagPool.contains(gTag)) {
                            teamTagPool.add(gTag);
                        }
                    }

                    for (String tag : teamTagPool) {
                        String color = tag.startsWith("#") ? "red" : colorPalette[rng.nextInt(colorPalette.length)];
                        handle.createUpdate("""
                            INSERT INTO team_tags (
                                id, event_id, team_number, tag, color, is_preset, created_by, created_at, updated_at
                            ) VALUES (
                                ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                            )
                        """)
                        .bind(0, deterministicId("tag:" + eventId + ":" + teamNum + ":" + tag))
                        .bind(1, eventId)
                        .bind(2, teamNum)
                        .bind(3, tag)
                        .bind(4, color)
                        .bind(5, tag.startsWith("#"))
                        .bind(6, hId)
                        .execute();

                        totalTagCount++;
                    }
                }

                System.out.println("\n🎉 成功为 Host [Lucalmz] 创建 2026 BIOBUZZ 仿真赛事！");
                System.out.println("--------------------------------------------------");
                System.out.println("赛事 ID       : " + eventId);
                System.out.println("赛事名称     : " + eventName);
                System.out.println("邀请码       : " + inviteCode);
                System.out.println("Host 用户名  : Lucalmz (默认密码: 123456)");
                System.out.println("绑定 FTC 代码: " + (boundFtcEventCode != null ? boundFtcYear + " / " + boundFtcEventCode : "无 (纯本地独立离线仿真)"));
                System.out.println("数据来源     : " + (finalUsedOfficialApi ? "FTC Events Official API v2.0 实时同步衍生" : "本地合成数据"));
                System.out.println("参赛队伍数   : " + finalTeams.size() + " 支");
                System.out.println("赛程场次数   : " + (qualScheduleCount + playoffScheduleCount) + " 场 (Qual: " + qualScheduleCount + ", Playoff: " + playoffScheduleCount + ")");
                System.out.println("展位档案数   : " + finalTeams.size() + " 份 (含球型兼容与自述轮次及自定义字段)");
                System.out.println("已生成打分记录: " + recordCount + " 条 (对齐官方净得分与轮次时间戳)");
                System.out.println("已生成战术标签: " + totalTagCount + " 个 (含 5 类预置违规与自定义标签)");
                System.out.println("--------------------------------------------------");
            });

        } catch (Exception e) {
            System.err.println("模拟过程发生异常: " + e.getMessage());
            e.printStackTrace();
            throw new RuntimeException("SimulateScouting failed", e);
        } finally {
            JdbiConfig.closeDataSources();
        }
    }

    private static JsonArray mergeTeamsFromMatches(JsonArray fetchedTeams, JsonArray matches) {
        Map<Integer, JsonObject> byTeam = new LinkedHashMap<>();
        if (fetchedTeams != null) {
            for (JsonElement el : fetchedTeams) {
                if (!el.isJsonObject()) continue;
                JsonObject t = el.getAsJsonObject();
                int num = getInt(t, "teamNumber", 0);
                if (num > 0) byTeam.put(num, t);
            }
        }
        if (matches != null) {
            for (JsonElement mEl : matches) {
                if (!mEl.isJsonObject()) continue;
                JsonArray mTeams = mEl.getAsJsonObject().getAsJsonArray("teams");
                if (mTeams == null) continue;
                for (JsonElement tEl : mTeams) {
                    if (!tEl.isJsonObject()) continue;
                    int num = getInt(tEl.getAsJsonObject(), "teamNumber", 0);
                    if (num > 0 && !byTeam.containsKey(num)) {
                        JsonObject fallback = new JsonObject();
                        fallback.addProperty("teamNumber", num);
                        fallback.addProperty("nameFull", "Team " + num);
                        fallback.addProperty("robotName", "");
                        fallback.addProperty("city", "");
                        fallback.addProperty("country", "");
                        byTeam.put(num, fallback);
                    }
                }
            }
        }
        JsonArray merged = new JsonArray();
        for (JsonObject t : byTeam.values()) {
            merged.add(t);
        }
        return merged;
    }

    private static int[] pickAllianceStarters(JsonArray matchTeams) {
        List<Integer> redOnField = new ArrayList<>();
        List<Integer> redAll = new ArrayList<>();
        List<Integer> blueOnField = new ArrayList<>();
        List<Integer> blueAll = new ArrayList<>();
        if (matchTeams != null) {
            for (JsonElement el : matchTeams) {
                if (!el.isJsonObject()) continue;
                JsonObject t = el.getAsJsonObject();
                int teamNum = getInt(t, "teamNumber", 0);
                if (teamNum <= 0) continue;
                String alliance = getStr(t, "alliance", "").toLowerCase(Locale.ROOT);
                boolean onField = !t.has("onField") || t.get("onField").isJsonNull() || t.get("onField").getAsBoolean();
                if ("red".equals(alliance)) {
                    redAll.add(teamNum);
                    if (onField) redOnField.add(teamNum);
                } else if ("blue".equals(alliance)) {
                    blueAll.add(teamNum);
                    if (onField) blueOnField.add(teamNum);
                }
            }
        }
        List<Integer> redPicked = redOnField.size() >= 2 ? redOnField : redAll;
        List<Integer> bluePicked = blueOnField.size() >= 2 ? blueOnField : blueAll;
        return new int[]{
            !redPicked.isEmpty() ? redPicked.get(0) : 0,
            redPicked.size() > 1 ? redPicked.get(1) : 0,
            !bluePicked.isEmpty() ? bluePicked.get(0) : 0,
            bluePicked.size() > 1 ? bluePicked.get(1) : 0
        };
    }

    private static Map<Integer, Double> computeTeamStrengthPriors(JsonArray matches) {
        Map<Integer, List<Double>> samples = new HashMap<>();
        if (matches != null) {
            for (JsonElement mEl : matches) {
                if (!mEl.isJsonObject()) continue;
                JsonObject m = mEl.getAsJsonObject();
                if (!m.has("scores") || m.get("scores").isJsonNull() || !m.get("scores").isJsonObject()) continue;
                JsonObject scores = m.getAsJsonObject("scores");
                int redNet = getAllianceNetScore(scores, "red");
                int blueNet = getAllianceNetScore(scores, "blue");
                int[] starters = pickAllianceStarters(m.getAsJsonArray("teams"));
                if (starters[0] > 0) samples.computeIfAbsent(starters[0], k -> new ArrayList<>()).add(redNet / 2.0);
                if (starters[1] > 0) samples.computeIfAbsent(starters[1], k -> new ArrayList<>()).add(redNet / 2.0);
                if (starters[2] > 0) samples.computeIfAbsent(starters[2], k -> new ArrayList<>()).add(blueNet / 2.0);
                if (starters[3] > 0) samples.computeIfAbsent(starters[3], k -> new ArrayList<>()).add(blueNet / 2.0);
            }
        }
        Map<Integer, Double> priors = new HashMap<>();
        for (Map.Entry<Integer, List<Double>> e : samples.entrySet()) {
            double sum = 0.0;
            for (double v : e.getValue()) sum += v;
            double avg = e.getValue().isEmpty() ? 55.0 : (sum / e.getValue().size());
            priors.put(e.getKey(), Math.max(18.0, Math.min(145.0, avg)));
        }
        return priors;
    }

    private static int getAllianceNetScore(JsonObject scoresObj, String alliance) {
        if (scoresObj == null || !scoresObj.has(alliance) || !scoresObj.get(alliance).isJsonObject()) return 60;
        JsonObject a = scoresObj.getAsJsonObject(alliance);
        if (a.has("totalPointsNp") && !a.get("totalPointsNp").isJsonNull()) {
            return Math.max(0, a.get("totalPointsNp").getAsInt());
        }
        if (a.has("finalScore") && !a.get("finalScore").isJsonNull()) {
            return Math.max(0, a.get("finalScore").getAsInt());
        }
        return 60;
    }

    private static int[] splitAlliancePoints(
            int t0, int t1, int allianceNet,
            boolean broken0, boolean broken1,
            Map<Integer, Double> priors, Random rng
    ) {
        if (t0 > 0 && t1 <= 0) return new int[]{allianceNet, 0};
        if (t1 > 0 && t0 <= 0) return new int[]{0, allianceNet};
        if (broken0 && !broken1) {
            int p0 = Math.min(6, Math.max(0, allianceNet / 15));
            return new int[]{p0, Math.max(0, allianceNet - p0)};
        }
        if (broken1 && !broken0) {
            int p1 = Math.min(6, Math.max(0, allianceNet / 15));
            return new int[]{Math.max(0, allianceNet - p1), p1};
        }
        double s0 = priors.getOrDefault(t0, 55.0);
        double s1 = priors.getOrDefault(t1, 55.0);
        double ratio0 = (s0 + s1) > 0 ? (s0 / (s0 + s1)) : 0.5;
        ratio0 = Math.max(0.28, Math.min(0.72, ratio0 + (rng.nextDouble() - 0.5) * 0.14));
        int noise = rng.nextInt(7) - 3; // slight +-3 pt scouting variance vs official net
        int p0 = Math.max(0, (int) Math.round(allianceNet * ratio0) + noise);
        int p1 = Math.max(0, allianceNet - p0);
        return new int[]{p0, p1};
    }

    private static GeneratedMatchBreakdown generateMatchBreakdownFromTarget(
            int targetPts, boolean isBroken, TeamPitTraits traits,
            int matchNum, int teamNumber, Random rng, Random tsRng
    ) {
        boolean autoLeave = !isBroken && (targetPts >= 15 || rng.nextInt(10) < 7);
        boolean autoPark = !isBroken && (targetPts >= 28 || rng.nextInt(10) < 7);
        int maxAutoBalls = isBroken ? 0 : Math.min(4, Math.max(0, (targetPts - 15) / 14));
        int autoBalls = isBroken ? 0 : (maxAutoBalls > 0 ? (1 + rng.nextInt(maxAutoBalls)) : (rng.nextInt(3) == 0 ? 1 : 0));
        int autoScore = (autoLeave ? 3 : 0) + (autoBalls * 3) + (autoPark ? 5 : 0);

        boolean teleopPark = !isBroken && (targetPts >= 22 || rng.nextInt(10) < 8);
        int flowerNectars = (!isBroken && traits.canScoreNectar() && targetPts >= 35) ? (1 + rng.nextInt(3)) : 0;
        int flowerBottomBonusCount = (!isBroken && traits.canScoreNectar() && flowerNectars > 0 && targetPts >= 48)
                ? rng.nextInt(Math.min(2, flowerNectars) + 1) : 0;
        int flowerPollens = (!isBroken && traits.canScorePollen() && targetPts >= 30) ? rng.nextInt(4) : 0;
        int gardenBalls = (!isBroken && targetPts >= 20) ? rng.nextInt(4) : 0;
        boolean flowerDescore = !isBroken && traits.hasDescoreMech() && (rng.nextInt(10) < 3);
        boolean g410EarlyFlowerFoul = !isBroken && traits.canScoreNectar() && (rng.nextInt(20) == 0);

        int endgameScore = (teleopPark ? 5 : 0)
                + (flowerNectars * 2)
                + (flowerBottomBonusCount * 5)
                + (flowerPollens * 2)
                + gardenBalls;

        int remainingTeleopPts = Math.max(0, targetPts - autoScore - endgameScore);
        int desiredBalls = isBroken ? rng.nextInt(2) : Math.max(3, remainingTeleopPts / 2);

        // Ensure mix of <6 cycle matches (unqualified predictCycleTimeSec) and >=6 cycle matches (qualified)
        int cycleCount;
        if (isBroken) {
            cycleCount = rng.nextInt(2);
        } else if (desiredBalls <= 10 || (matchNum % 4 == 0 && desiredBalls < 16)) {
            cycleCount = 3 + rng.nextInt(3); // 3~5 cycles -> null predictCycleTimeSec
        } else {
            cycleCount = Math.min(10, Math.max(6, (int) Math.ceil(desiredBalls / 3.0)));
        }

        JsonArray cyclesArr = new JsonArray();
        JsonArray teleopMissedArr = new JsonArray();
        int totalBalls = 0;
        if (cycleCount > 0) {
            int remaining = desiredBalls;
            for (int c = 0; c < cycleCount; c++) {
                int leftCycles = cycleCount - c - 1;
                int balls;
                if (c == cycleCount - 1) {
                    balls = Math.max(1, Math.min(5, remaining));
                } else {
                    int avg = Math.max(1, Math.min(4, Math.round((float) remaining / Math.max(1, leftCycles + 1))));
                    balls = Math.max(1, Math.min(5, avg + (rng.nextInt(3) - 1)));
                }
                remaining = Math.max(0, remaining - balls);
                cyclesArr.add(balls);
                totalBalls += balls;
                teleopMissedArr.add(rng.nextInt(10) < 3 ? 1 : 0);
            }
        }
        int teleopScore = totalBalls * 2;
        int totalScore = autoScore + teleopScore + endgameScore;

        JsonArray cycleTimestampsArr = new JsonArray();
        List<Long> cycleTimestampList = new ArrayList<>();
        if (cycleCount > 0) {
            long matchTeleopStartMs = 1_760_000_000_000L + (matchNum * 300_000L);
            int teamBaseCycleMs = 7_500 + (Math.floorMod(teamNumber * 31, 7) * 1_100);
            long cursorMs = matchTeleopStartMs + 8_000L + tsRng.nextInt(5_000);
            for (int c = 0; c < cycleCount; c++) {
                if (c > 0) {
                    int intervalMs = Math.max(4_500, teamBaseCycleMs + tsRng.nextInt(3_200) - 800);
                    cursorMs += intervalMs;
                }
                cycleTimestampsArr.add(cursorMs);
                cycleTimestampList.add(cursorMs);
            }
        }
        Double predictCycleTimeSec = computePredictCycleTimeSec(cycleTimestampList);

        return new GeneratedMatchBreakdown(
                autoLeave, autoBalls, autoPark, autoScore,
                cycleCount, totalBalls, teleopScore, cyclesArr, teleopMissedArr,
                cycleTimestampsArr, predictCycleTimeSec,
                teleopPark, flowerNectars, flowerBottomBonusCount, flowerPollens, gardenBalls,
                flowerDescore, g410EarlyFlowerFoul, endgameScore, totalScore
        );
    }

    private static String normalizeLevel(String raw) {
        if (raw == null) return "QUALIFICATION";
        String up = raw.trim().toUpperCase(Locale.ROOT);
        if (up.startsWith("PLAY") || up.startsWith("SEMI") || up.startsWith("FINAL") || up.startsWith("ELIM")) {
            return "PLAYOFF";
        }
        return "QUALIFICATION";
    }

    private static String getStr(JsonObject obj, String key, String fallback) {
        if (obj == null || !obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsString();
        } catch (Exception e) {
            return fallback;
        }
    }

    private static int getInt(JsonObject obj, String key, int fallback) {
        if (obj == null || !obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsInt();
        } catch (Exception e) {
            return fallback;
        }
    }

    record GeneratedMatchBreakdown(
            boolean autoLeave, int autoBalls, boolean autoPark, int autoScore,
            int cycleCount, int totalBalls, int teleopScore,
            JsonArray cyclesArr, JsonArray teleopMissedArr,
            JsonArray cycleTimestampsArr, Double predictCycleTimeSec,
            boolean teleopPark, int flowerNectars, int flowerBottomBonusCount,
            int flowerPollens, int gardenBalls,
            boolean flowerDescore, boolean g410EarlyFlowerFoul,
            int endgameScore, int totalScore
    ) {}

    record TeamPitTraits(String ballCompatibility, String flowerMechanism, boolean hasDescoreMech) {
        boolean hasFlowerMechanism() {
            return flowerMechanism != null
                    && !flowerMechanism.isBlank()
                    && !"无".equals(flowerMechanism.trim())
                    && !"none".equalsIgnoreCase(flowerMechanism.trim());
        }

        boolean canScoreNectar() {
            return hasFlowerMechanism() && !"pollen_only".equalsIgnoreCase(ballCompatibility);
        }

        boolean canScorePollen() {
            return hasFlowerMechanism() && !"nectar_only".equalsIgnoreCase(ballCompatibility);
        }
    }

    /**
     * 按 BIOBUZZ predictCycleTime 契约计算单场预测循环耗时（秒）：
     * - 仅保留正且严格单调递增的时间戳，相邻有效间隔 dt = (t[i] - t[i-1]) / 1000，仅保留 0 < dt <= 120；
     * - 若有效间隔 < 5 个，返回 null（不达标）；
     * - 若 >= 5 个，升序排序后去掉最短 1 次，取接下来较短的 4 次求均值并四舍五入到 0.1 秒精度。
     */
    public static Double computePredictCycleTimeSec(List<Long> timestamps) {
        if (timestamps == null || timestamps.size() < 6) {
            return null;
        }
        List<Long> validTimestamps = new ArrayList<>();
        for (Long ts : timestamps) {
            if (ts == null || ts <= 0L) {
                continue;
            }
            if (!validTimestamps.isEmpty() && ts <= validTimestamps.get(validTimestamps.size() - 1)) {
                continue;
            }
            validTimestamps.add(ts);
        }
        if (validTimestamps.size() < 6) {
            return null;
        }
        List<Double> validIntervals = new ArrayList<>();
        for (int i = 1; i < validTimestamps.size(); i++) {
            double dtSec = (validTimestamps.get(i) - validTimestamps.get(i - 1)) / 1000.0;
            if (dtSec > 0.0 && dtSec <= 120.0) {
                validIntervals.add(dtSec);
            }
        }
        if (validIntervals.size() < 5) {
            return null;
        }
        Collections.sort(validIntervals);
        double sum = 0.0;
        for (int i = 1; i < 5; i++) {
            sum += validIntervals.get(i);
        }
        return Math.round((sum / 4.0) * 10.0) / 10.0;
    }

    /**
     * Deterministic UUIDv3 derived from natural composite keys so re-running SimulateScouting
     * produces stable row IDs across H2 and client IndexedDB/CRDT caches instead of duplicates.
     */
    private static String deterministicId(String key) {
        return UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8)).toString();
    }

    private static void ensureUserWithoutOverwritingPassword(
            org.jdbi.v3.core.Handle handle, String userId, String username, String defaultPasswordHash
    ) {
        Optional<String> existingId = handle.createQuery("SELECT id FROM users WHERE id = ?")
                .bind(0, userId)
                .mapTo(String.class)
                .findOne();
        if (existingId.isEmpty()) {
            handle.execute("INSERT INTO users (id, username, password) VALUES (?, ?, ?)", userId, username, defaultPasswordHash);
        } else {
            // Preserve custom passwords set by the user on existing local accounts
            handle.execute("UPDATE users SET password = ? WHERE id = ? AND (password IS NULL OR password = '')", defaultPasswordHash, userId);
        }
    }

    private static String resolveEventInviteCode(org.jdbi.v3.core.Handle handle, String eventId, String seed) {
        Optional<String> existing = handle.createQuery("SELECT invite_code FROM events WHERE id = ?")
                .bind(0, eventId)
                .mapTo(String.class)
                .findOne();
        if (existing.isPresent() && InviteCodeUtil.validate(existing.get()).isValidV2()) {
            return existing.get();
        }
        String candidate = InviteCodeUtil.deriveValidV2FromRaw(seed);
        if (!isInviteCodeTakenByOther(handle, candidate, eventId)) {
            return candidate;
        }
        String salted = InviteCodeUtil.deriveValidV2FromRaw(seed + ":" + eventId);
        if (!isInviteCodeTakenByOther(handle, salted, eventId)) {
            return salted;
        }
        for (int attempt = 0; attempt < 16; attempt++) {
            String gen = InviteCodeUtil.generate();
            if (!isInviteCodeTakenByOther(handle, gen, eventId)) {
                return gen;
            }
        }
        return InviteCodeUtil.generate();
    }

    private static boolean isInviteCodeTakenByOther(org.jdbi.v3.core.Handle handle, String code, String eventId) {
        return handle.createQuery("SELECT 1 FROM events WHERE UPPER(invite_code) = UPPER(?) AND id <> ?")
                .bind(0, code)
                .bind(1, eventId)
                .mapTo(Integer.class)
                .findOne()
                .isPresent();
    }
}
