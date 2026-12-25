package com.bear27570.app;

import com.bear27570.app.dao.EventDao;
import com.bear27570.app.dao.RecordDao;
import com.bear27570.app.dao.UserDao;
import com.bear27570.app.model.EventMember;
import com.bear27570.app.model.ScoutingEvent;
import com.bear27570.app.model.ScoutingRecord;
import com.bear27570.app.model.User;
import org.flywaydb.core.Flyway;
import org.jdbi.v3.core.Jdbi;
import org.jdbi.v3.sqlobject.SqlObjectPlugin;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class DaoTest {
    private Jdbi jdbi;

    @BeforeEach
    void setUp() {
        String url = "jdbc:h2:mem:test_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1";
        
        Flyway.configure()
            .dataSource(url, "sa", "")
            .locations("classpath:db")
            .load()
            .migrate();
        
        jdbi = Jdbi.create(url, "sa", "");
        jdbi.installPlugin(new SqlObjectPlugin());
    }

    @Test
    void testUserDao() {
        jdbi.useExtension(UserDao.class, dao -> {
            User u = new User("u1", "testuser");
            u.setPassword("pass");
            dao.upsert(u);
            User found = dao.findByUsername("testuser");
            assertThat(found).isNotNull();
            assertThat(found.getId()).isEqualTo("u1");
            assertThat(found.getPassword()).isEqualTo("pass");
        });
    }

    @Test
    void testEventDao() {
        jdbi.useExtension(UserDao.class, dao -> {
            User host = new User("host1", "hostuser");
            host.setPassword("pass");
            dao.upsert(host);
        });

        jdbi.useExtension(EventDao.class, dao -> {
            ScoutingEvent e = new ScoutingEvent();
            e.setId("e1");
            e.setName("Test Event");
            e.setInviteCode("CODE1");
            e.setHostId("host1");
            dao.insert(e);

            ScoutingEvent found = dao.findById("e1");
            assertThat(found).isNotNull();
            assertThat(found.getName()).isEqualTo("Test Event");

            ScoutingEvent byCode = dao.findByInviteCode("CODE1");
            assertThat(byCode).isNotNull();
        });
    }

    @Test
    void testRecordDaoTieBreakerAndVersionPrecedence() {
        jdbi.useExtension(UserDao.class, dao -> {
            User host = new User("host1", "hostuser");
            host.setPassword("pass");
            dao.upsert(host);
            User scoutA = new User("scoutA", "scoutA");
            scoutA.setPassword("pass");
            dao.upsert(scoutA);
            User scoutB = new User("scoutB", "scoutB");
            scoutB.setPassword("pass");
            dao.upsert(scoutB);
        });

        jdbi.useExtension(EventDao.class, dao -> {
            ScoutingEvent e = new ScoutingEvent();
            e.setId("e1");
            e.setName("Tie Breaker Event");
            e.setInviteCode("TIEBRK");
            e.setHostId("host1");
            dao.insert(e);
        });

        jdbi.useExtension(RecordDao.class, dao -> {
            // 1. Initial insert: version 1, totalScore = 100, with authorPubKey / authorSig
            ScoutingRecord r1 = new ScoutingRecord();
            r1.setId("rec1");
            r1.setEventId("e1");
            r1.setScoutId("scoutA");
            r1.setScoutName("Scout A");
            r1.setMatchNumber(1);
            r1.setTeamNumber(27570);
            r1.setTotalScore(100);
            r1.setVersion(1);
            r1.setAuthorPubKey("pubKeyA");
            r1.setAuthorSig("sigV1");
            r1.setUpdatedAt("2026-08-14 10:00:00");
            dao.upsert(r1);

            ScoutingRecord fetched = dao.findById("rec1");
            assertThat(fetched).isNotNull();
            assertThat(fetched.getTotalScore()).isEqualTo(100);
            assertThat(fetched.getVersion()).isEqualTo(1);
            assertThat(fetched.getAuthorPubKey()).isEqualTo("pubKeyA");
            assertThat(fetched.getAuthorSig()).isEqualTo("sigV1");

            // 2. Higher version (version 2) should overwrite and update signature
            ScoutingRecord r2 = new ScoutingRecord();
            r2.setId("rec1");
            r2.setEventId("e1");
            r2.setScoutId("scoutA");
            r2.setScoutName("Scout A");
            r2.setMatchNumber(1);
            r2.setTeamNumber(27570);
            r2.setTotalScore(150);
            r2.setVersion(2);
            r2.setAuthorPubKey("pubKeyA");
            r2.setAuthorSig("sigV2");
            r2.setUpdatedAt("2026-08-14 10:05:00");
            dao.upsert(r2);

            fetched = dao.findById("rec1");
            assertThat(fetched.getTotalScore()).isEqualTo(150);
            assertThat(fetched.getVersion()).isEqualTo(2);
            assertThat(fetched.getAuthorSig()).isEqualTo("sigV2");

            // 3. Lower version (version 1) should be REJECTED (not overwrite)
            ScoutingRecord rOld = new ScoutingRecord();
            rOld.setId("rec1");
            rOld.setEventId("e1");
            rOld.setScoutId("scoutA");
            rOld.setScoutName("Scout A");
            rOld.setMatchNumber(1);
            rOld.setTeamNumber(27570);
            rOld.setTotalScore(50);
            rOld.setVersion(1);
            rOld.setUpdatedAt("2026-08-14 10:10:00");
            dao.upsert(rOld);

            fetched = dao.findById("rec1");
            assertThat(fetched.getTotalScore()).isEqualTo(150); // Still 150
            assertThat(fetched.getVersion()).isEqualTo(2);

            // 4. Higher version without new signature preserves existing signature only when
            //    all signed canonical fields remain identical; mutating content clears stale sigs.
            ScoutingRecord r3Same = new ScoutingRecord();
            r3Same.setId("rec1");
            r3Same.setEventId("e1");
            r3Same.setScoutId("scoutA");
            r3Same.setScoutName("Scout A");
            r3Same.setMatchNumber(1);
            r3Same.setTeamNumber(27570);
            r3Same.setTotalScore(150);
            r3Same.setVersion(3);
            r3Same.setHostSig("hostSigV3");
            r3Same.setUpdatedAt("2026-08-14 10:12:00");
            dao.upsert(r3Same);

            fetched = dao.findById("rec1");
            assertThat(fetched.getTotalScore()).isEqualTo(150);
            assertThat(fetched.getVersion()).isEqualTo(3);
            assertThat(fetched.getAuthorPubKey()).isEqualTo("pubKeyA");
            assertThat(fetched.getAuthorSig()).isEqualTo("sigV2");
            assertThat(fetched.getHostSig()).isEqualTo("hostSigV3");

            ScoutingRecord r3 = new ScoutingRecord();
            r3.setId("rec1");
            r3.setEventId("e1");
            r3.setScoutId("scoutA");
            r3.setScoutName("Scout A");
            r3.setMatchNumber(1);
            r3.setTeamNumber(27570);
            r3.setTotalScore(200);
            r3.setVersion(4);
            r3.setHostSig("hostSigV4");
            r3.setUpdatedAt("2026-08-14 10:15:00");
            dao.upsert(r3);

            fetched = dao.findById("rec1");
            assertThat(fetched.getTotalScore()).isEqualTo(200);
            assertThat(fetched.getVersion()).isEqualTo(4);
            assertThat(fetched.getAuthorPubKey()).isNull();
            assertThat(fetched.getAuthorSig()).isNull();
            assertThat(fetched.getHostSig()).isEqualTo("hostSigV4");

            // 5. Same version: newer updatedAt overwrites older updatedAt
            ScoutingRecord r4 = new ScoutingRecord();
            r4.setId("rec1");
            r4.setEventId("e1");
            r4.setScoutId("scoutA");
            r4.setScoutName("Scout A");
            r4.setMatchNumber(1);
            r4.setTeamNumber(27570);
            r4.setTotalScore(220);
            r4.setVersion(4); // Same version 4
            r4.setUpdatedAt("2026-08-14 10:20:00"); // Newer than 10:15:00
            dao.upsert(r4);

            fetched = dao.findById("rec1");
            assertThat(fetched.getTotalScore()).isEqualTo(220);

            // 6. Same version: older updatedAt is rejected
            ScoutingRecord r5 = new ScoutingRecord();
            r5.setId("rec1");
            r5.setEventId("e1");
            r5.setScoutId("scoutA");
            r5.setScoutName("Scout A");
            r5.setMatchNumber(1);
            r5.setTeamNumber(27570);
            r5.setTotalScore(210);
            r5.setVersion(4);
            r5.setUpdatedAt("2026-08-14 10:10:00"); // Older than 10:20:00
            dao.upsert(r5);

            fetched = dao.findById("rec1");
            assertThat(fetched.getTotalScore()).isEqualTo(220); // Not overwritten
        });
    }

    @Test
    void testFutureTimeClamping() {
        jdbi.useExtension(UserDao.class, dao -> {
            User host = new User("host1", "hostuser");
            host.setPassword("pass");
            dao.upsert(host);
        });

        jdbi.useExtension(EventDao.class, dao -> {
            ScoutingEvent e = new ScoutingEvent();
            e.setId("e1");
            e.setName("Time Event");
            e.setInviteCode("TIMEEVT");
            e.setHostId("host1");
            dao.insert(e);
        });

        jdbi.useExtension(RecordDao.class, dao -> {
            // Future time clamping: updatedAt > 5 seconds in future gets clamped
            ScoutingRecord futureRecord = new ScoutingRecord();
            futureRecord.setId("future_rec");
            futureRecord.setEventId("e1");
            futureRecord.setScoutId("host1");
            futureRecord.setScoutName("Host");
            futureRecord.setMatchNumber(1);
            futureRecord.setTeamNumber(27570);
            futureRecord.setTotalScore(99);
            futureRecord.setVersion(1);
            // Set 1 hour in the future
            futureRecord.setUpdatedAt("2099-01-01 00:00:00");
            dao.upsert(futureRecord);

            ScoutingRecord fetched = dao.findById("future_rec");
            assertThat(fetched).isNotNull();
            assertThat(fetched.getUpdatedAt()).doesNotContain("2099-01-01"); // Clamped to server timestamp!
        });
    }

    @Test
    void testIsHostMapper() {
        String eventId = UUID.randomUUID().toString();
        String hostId = "user-host-mapper";
        String scoutId = "user-scout-mapper";

        jdbi.useExtension(UserDao.class, dao -> {
            User host = new User(hostId, "HostAlice");
            host.setPassword("pass");
            dao.upsert(host);

            User scout = new User(scoutId, "ScoutBob");
            scout.setPassword("pass");
            dao.upsert(scout);
        });

        jdbi.useExtension(EventDao.class, dao -> {
            ScoutingEvent evt = new ScoutingEvent();
            evt.setId(eventId);
            evt.setName("2026 FTC Championship");
            evt.setInviteCode("BEAR27");
            evt.setHostId(hostId);
            evt.setFtcYear(2026);
            evt.setFtcEventCode("CNCMPLB");
            dao.insert(evt);
            dao.joinEvent(eventId, scoutId);

            ScoutingEvent loaded = dao.findById(eventId);
            assertThat(loaded).isNotNull();
            assertThat(loaded.getId()).isEqualTo(eventId);
            assertThat(loaded.getName()).isEqualTo("2026 FTC Championship");
            assertThat(loaded.getInviteCode()).isEqualTo("BEAR27");
            assertThat(loaded.getHostId()).isEqualTo(hostId);
            assertThat(loaded.getFtcYear()).isEqualTo(2026);
            assertThat(loaded.getFtcEventCode()).isEqualTo("CNCMPLB");

            assertThat(dao.isHost(eventId, hostId)).isTrue();
            assertThat(dao.isHost(eventId, scoutId)).isFalse();
            assertThat(dao.isMember(eventId, hostId)).isTrue();
            assertThat(dao.isMember(eventId, scoutId)).isTrue();

            List<EventMember> members = dao.findMembersByEvent(eventId);
            assertThat(members).hasSize(2);
            assertThat(members.get(0).getId()).isEqualTo(hostId);
            assertThat(members.get(0).isHost()).isTrue();
            assertThat(members.get(1).getId()).isEqualTo(scoutId);
            assertThat(members.get(1).isHost()).isFalse();
        });
    }

    @Test
    void testTeamTagDao() {
        // Setup User and Event
        jdbi.useExtension(UserDao.class, dao -> {
            User host = new User("host1", "hostuser");
            host.setPassword("pass");
            dao.upsert(host);
        });

        jdbi.useExtension(EventDao.class, dao -> {
            ScoutingEvent e = new ScoutingEvent();
            e.setId("e1");
            e.setName("Test Event");
            e.setInviteCode("ABC123");
            e.setHostId("host1");
            dao.insert(e);
        });

        jdbi.useExtension(com.bear27570.app.dao.TeamTagDao.class, dao -> {
            // 1. Insert tags
            com.bear27570.app.model.TeamTag t1 = new com.bear27570.app.model.TeamTag(
                "tag1", "e1", 27570, "preset.dual_motor_hang", "green", true, "host1"
            );
            com.bear27570.app.model.TeamTag t2 = new com.bear27570.app.model.TeamTag(
                "tag2", "e1", 27570, "fast_intake", "blue", false, "host1"
            );
            com.bear27570.app.model.TeamTag t3 = new com.bear27570.app.model.TeamTag(
                "tag3", "e1", 19600, "tippy", "red", false, "host1"
            );

            dao.upsert(t1);
            dao.upsert(t2);
            dao.upsert(t3);

            // 2. Query
            List<com.bear27570.app.model.TeamTag> eventTags = dao.findByEvent("e1");
            assertThat(eventTags).hasSize(3);

            List<com.bear27570.app.model.TeamTag> teamTags = dao.findByEventAndTeam("e1", 27570);
            assertThat(teamTags).hasSize(2);

            assertThat(dao.countByEventAndTeam("e1", 27570)).isEqualTo(2);

            com.bear27570.app.model.TeamTag specific = dao.findSpecific("e1", 27570, "preset.dual_motor_hang");
            assertThat(specific).isNotNull();
            assertThat(specific.isPreset()).isTrue();
            assertThat(specific.getColor()).isEqualTo("green");

            // 3. Idempotent upsert (update color)
            com.bear27570.app.model.TeamTag t1Updated = new com.bear27570.app.model.TeamTag(
                "tag1_new_id", "e1", 27570, "preset.dual_motor_hang", "purple", true, "host1"
            );
            dao.upsert(t1Updated);
            assertThat(dao.countByEventAndTeam("e1", 27570)).isEqualTo(2);
            assertThat(dao.findSpecific("e1", 27570, "preset.dual_motor_hang").getColor()).isEqualTo("purple");

            // 4. Delete
            dao.delete("e1", 27570, "fast_intake");
            assertThat(dao.findByEventAndTeam("e1", 27570)).hasSize(1);
        });

        // 5. Cascade delete on event deletion (V28)
        jdbi.useExtension(EventDao.class, dao -> {
            dao.delete("e1");
        });

        jdbi.useExtension(com.bear27570.app.dao.TeamTagDao.class, dao -> {
            assertThat(dao.findByEvent("e1")).isEmpty();
        });
    }

    @Test
    void testPurgeExpiredTombstones() {
        jdbi.useExtension(UserDao.class, dao -> {
            User host = new User("u_tomb", "tombuser");
            host.setPassword("pass");
            dao.upsert(host);
        });

        jdbi.useExtension(EventDao.class, dao -> {
            ScoutingEvent e = new ScoutingEvent();
            e.setId("e_tomb");
            e.setName("Tombstone Test Event");
            e.setHostId("u_tomb");
            e.setInviteCode("TOMB01");
            dao.insert(e);
        });

        // Seed 3 records directly via handle to precisely control timestamps
        jdbi.useHandle(handle -> {
            // 1. Active record with old updated_at (20 days ago) -> MUST NOT be deleted!
            handle.execute("""
                INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                    auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status, is_broken, is_deleted,
                    created_at, updated_at, version)
                VALUES ('rec_active_old', 'e_tomb', 'u_tomb', 'scout', 1, 100, 10, 10, 10, 30, '', '{}', 'SYNCED', FALSE, FALSE,
                    DATEADD('DAY', -20, CURRENT_TIMESTAMP), DATEADD('DAY', -20, CURRENT_TIMESTAMP), 1)
            """);

            // 2. Fresh tombstone (5 days ago) -> MUST NOT be deleted (preserved for P2P sync)!
            handle.execute("""
                INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                    auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status, is_broken, is_deleted,
                    created_at, updated_at, version)
                VALUES ('rec_tomb_fresh', 'e_tomb', 'u_tomb', 'scout', 2, 200, 10, 10, 10, 30, '', '{}', 'SYNCED', FALSE, TRUE,
                    DATEADD('DAY', -5, CURRENT_TIMESTAMP), DATEADD('DAY', -5, CURRENT_TIMESTAMP), 2)
            """);

            // 3. Expired tombstone (20 days ago) -> MUST BE PURGED!
            handle.execute("""
                INSERT INTO scouting_records (id, event_id, scout_id, scout_name, match_number, team_number,
                    auto_score, teleop_score, endgame_score, total_score, notes, raw_data, sync_status, is_broken, is_deleted,
                    created_at, updated_at, version)
                VALUES ('rec_tomb_expired', 'e_tomb', 'u_tomb', 'scout', 3, 300, 10, 10, 10, 30, '', '{}', 'SYNCED', FALSE, TRUE,
                    DATEADD('DAY', -20, CURRENT_TIMESTAMP), DATEADD('DAY', -20, CURRENT_TIMESTAMP), 2)
            """);
        });

        int purged = jdbi.withExtension(RecordDao.class, RecordDao::purgeExpiredTombstones);
        assertThat(purged).isEqualTo(1);

        jdbi.useExtension(RecordDao.class, dao -> {
            assertThat(dao.findById("rec_active_old")).isNotNull();
            assertThat(dao.findById("rec_tomb_fresh")).isNotNull();
            assertThat(dao.findById("rec_tomb_expired")).isNull();
        });
    }
}
