package com.bear27570.app.db;

import com.bear27570.app.util.InviteCodeUtil;
import org.flywaydb.core.Flyway;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class LegacyInviteCodeUpgraderTest {

    private Jdbi jdbi;

    @BeforeEach
    void setUp() {
        String url = "jdbc:h2:mem:legacy_code_upgrader_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1";
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db").load().migrate();
        jdbi = JdbiConfig.create(url, "sa", "");
        jdbi.useHandle(h -> {
            h.execute("INSERT INTO users (id, username, password) VALUES ('u-host', 'Host', 'pw')");
            h.execute("INSERT INTO users (id, username, password) VALUES ('external_host', 'External Host', '')");
        });
    }

    @AfterEach
    void tearDown() {
        JdbiConfig.closeDataSources();
    }

    @Test
    void testUpgradesAuthoritativeLegacy6SkipsStubsAndConflictsAndIsIdempotent() {
        String abcdefUpgraded = InviteCodeUtil.upgradeLegacyCode("ABCDEF");
        String clashOld = "SPWNSH";
        String clashUpgraded = InviteCodeUtil.upgradeLegacyCode(clashOld);
        String alreadyV2 = InviteCodeUtil.generate();

        jdbi.useHandle(h -> {
            // 1. Legacy 6-char authoritative room -> MUST upgrade
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-legacy-1', 'Old Room', 'ABCDEF', 'u-host')");
            // 2. Temporary ext_ stub -> MUST NOT upgrade
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('ext_234567', 'Stub', '234567', 'external_host')");
            // 3. Authoritative room whose upgraded code collides with another room -> MUST skip
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-clash-old', 'Clash Old', ?, 'u-host')", clashOld);
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-clash-new', 'Clash New', ?, 'u-host')", clashUpgraded);
            // 4. Already valid 7-char room -> untouched
            h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('evt-v2', 'Modern', ?, 'u-host')", alreadyV2);
        });

        int firstRun = LegacyInviteCodeUpgrader.migrate(jdbi);
        assertThat(firstRun).isEqualTo(1);

        jdbi.useHandle(h -> {
            assertThat(h.createQuery("SELECT invite_code FROM events WHERE id = 'evt-legacy-1'").mapTo(String.class).one())
                    .isEqualTo(abcdefUpgraded);
            assertThat(h.createQuery("SELECT invite_code FROM events WHERE id = 'ext_234567'").mapTo(String.class).one())
                    .isEqualTo("234567");
            assertThat(h.createQuery("SELECT invite_code FROM events WHERE id = 'evt-clash-old'").mapTo(String.class).one())
                    .isEqualTo(clashOld);
            assertThat(h.createQuery("SELECT invite_code FROM events WHERE id = 'evt-clash-new'").mapTo(String.class).one())
                    .isEqualTo(clashUpgraded);
            assertThat(h.createQuery("SELECT invite_code FROM events WHERE id = 'evt-v2'").mapTo(String.class).one())
                    .isEqualTo(alreadyV2);
        });

        // Idempotent rerun performs zero further updates
        int secondRun = LegacyInviteCodeUpgrader.migrate(jdbi);
        assertThat(secondRun).isEqualTo(0);
    }

    @Test
    void testUpgradesMalformedAmbiguousAuthoritativeCodeLikeCnhaq1ToValidV2() {
        jdbi.useHandle(h ->
                h.execute("INSERT INTO events (id, name, invite_code, host_id) VALUES ('EVENT_CNHAQ1', 'Legacy Sim', 'CNHAQ1', 'u-host')"));

        int upgraded = LegacyInviteCodeUpgrader.migrate(jdbi);
        assertThat(upgraded).isEqualTo(1);

        String newCode = jdbi.withHandle(h ->
                h.createQuery("SELECT invite_code FROM events WHERE id = 'EVENT_CNHAQ1'").mapTo(String.class).one());
        assertThat(InviteCodeUtil.isValidV2(newCode)).isTrue();
        assertThat(newCode).hasSize(7);
        assertThat(newCode).isEqualTo(InviteCodeUtil.deriveValidV2FromRaw("CNHAQ1"));

        assertThat(LegacyInviteCodeUpgrader.migrate(jdbi)).isZero();
    }
}
