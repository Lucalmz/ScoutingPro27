package com.bear27570.app.db;

import com.bear27570.app.util.InviteCodeUtil;
import org.jdbi.v3.core.Jdbi;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.List;
import java.util.Map;

/**
 * Startup migrator that deterministically upgrades legacy 6-character authoritative events
 * to 7-character Luhn mod 32 checksummed invite codes (`legacy6 -> legacy6 + check(legacy6)`).
 *
 * <p>Why skip `ext_*` stubs and `external_host` rows: temporary stubs represent unverified
 * offline placeholders and must never be silently promoted or allowed to squat an upgraded code.
 */
public final class LegacyInviteCodeUpgrader {

    private static final Logger logger = LoggerFactory.getLogger(LegacyInviteCodeUpgrader.class);

    private LegacyInviteCodeUpgrader() {
    }

    public static int migrate(Jdbi jdbi) {
        return jdbi.inTransaction(handle -> {
            List<Map<String, Object>> candidates = handle.createQuery("""
                    SELECT id, invite_code, host_id
                    FROM events
                    WHERE invite_code IS NOT NULL
                      AND id NOT LIKE 'ext_%'
                      AND host_id != 'external_host'
                    """)
                    .mapToMap()
                    .list();

            int upgradedCount = 0;
            for (Map<String, Object> row : candidates) {
                String id = String.valueOf(row.get("id"));
                String oldCode = String.valueOf(row.get("invite_code"));
                if (!InviteCodeUtil.isLegacy6(oldCode)) {
                    continue;
                }
                String normalizedOld = InviteCodeUtil.normalize(oldCode);
                String upgradedCode = InviteCodeUtil.upgradeLegacyCode(normalizedOld);

                Long conflict = handle.createQuery(
                        "SELECT COUNT(*) FROM events WHERE invite_code = :code AND id != :id")
                        .bind("code", upgradedCode)
                        .bind("id", id)
                        .mapTo(Long.class)
                        .one();
                if (conflict != null && conflict > 0L) {
                    logger.warn("Skipped legacy invite code upgrade for event {}: target {} already occupied",
                            id, upgradedCode);
                    continue;
                }

                handle.createUpdate("UPDATE events SET invite_code = :upgraded WHERE id = :id")
                        .bind("upgraded", upgradedCode)
                        .bind("id", id)
                        .execute();
                upgradedCount++;
                logger.info("Upgraded legacy invite code for event {}: {} -> {}", id, normalizedOld, upgradedCode);
            }
            return upgradedCount;
        });
    }
}
