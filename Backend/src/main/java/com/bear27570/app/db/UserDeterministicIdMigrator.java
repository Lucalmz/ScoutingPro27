package com.bear27570.app.db;

import com.bear27570.app.service.CrdtProjectionService;
import com.bear27570.app.util.UserUtil;
import org.jdbi.v3.core.Handle;
import org.jdbi.v3.core.Jdbi;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.*;

public class UserDeterministicIdMigrator {

    private static final Logger logger = LoggerFactory.getLogger(UserDeterministicIdMigrator.class);

    public static void migrate(Jdbi jdbi) {
        jdbi.useTransaction(handle -> {
            // Disable referential integrity temporarily in H2 for safe batch ID transformation
            handle.execute("SET REFERENTIAL_INTEGRITY FALSE");
            try {
                List<com.bear27570.app.model.User> userRows = handle.createQuery(
                        "SELECT id, username, password, created_at FROM users ORDER BY created_at ASC"
                ).mapToBean(com.bear27570.app.model.User.class).list();

                if (userRows.isEmpty()) {
                    return;
                }

                // Group users by normalized username (trimmed, lowercase)
                Map<String, List<com.bear27570.app.model.User>> grouped = new LinkedHashMap<>();
                for (com.bear27570.app.model.User u : userRows) {
                    String username = u.getUsername();
                    if (username == null) continue;
                    String normalized = username.trim().toLowerCase(Locale.ROOT);
                    grouped.computeIfAbsent(normalized, k -> new ArrayList<>()).add(u);
                }

                for (Map.Entry<String, List<com.bear27570.app.model.User>> entry : grouped.entrySet()) {
                    List<com.bear27570.app.model.User> group = entry.getValue();
                    if (group.isEmpty()) continue;

                    // Primary user in this group
                    com.bear27570.app.model.User primaryUser = group.get(0);
                    String primaryOldId = primaryUser.getId();
                    String primaryUsername = primaryUser.getUsername();
                    String primaryPassword = primaryUser.getPassword();
                    String primaryTargetId = UserUtil.generateDeterministicUserId(primaryUsername);

                    // Update primary user ID if changed
                    if (!primaryOldId.equals(primaryTargetId)) {
                        boolean targetExists = handle.createQuery("SELECT COUNT(*) FROM users WHERE id = ?")
                                .bind(0, primaryTargetId)
                                .mapTo(Integer.class)
                                .one() > 0;

                        if (targetExists) {
                            // Target user row already exists; redirect foreign keys and merge into target
                            updateForeignKeys(handle, primaryOldId, primaryTargetId);
                            if (primaryPassword != null && !primaryPassword.isBlank()) {
                                handle.execute("UPDATE users SET password = ? WHERE id = ? AND (password IS NULL OR password = '')",
                                        primaryPassword, primaryTargetId);
                            }
                            handle.execute("DELETE FROM users WHERE id = ?", primaryOldId);
                            logger.info("Target user {} already existed; merged legacy user {} into it", primaryTargetId, primaryOldId);
                        } else {
                            handle.execute("UPDATE users SET id = ? WHERE id = ?", primaryTargetId, primaryOldId);
                            updateForeignKeys(handle, primaryOldId, primaryTargetId);
                            logger.info("Migrated user '{}' ID from {} to deterministic {}", primaryUsername, primaryOldId, primaryTargetId);
                        }
                    }

                    // Handle subsequent users in the same normalized group
                    int legacyAliasIndex = 1;
                    for (int i = 1; i < group.size(); i++) {
                        com.bear27570.app.model.User secondaryUser = group.get(i);
                        String secOldId = secondaryUser.getId();
                        if (secOldId.equals(primaryTargetId)) {
                            // Already the target primary user row
                            continue;
                        }
                        String secUsername = secondaryUser.getUsername();
                        String secPassword = secondaryUser.getPassword();

                        // Check if it's the exact same password/account
                        boolean samePassword = Objects.equals(primaryPassword, secPassword) ||
                                (secPassword == null || secPassword.isBlank());

                        if (samePassword) {
                            // Merge into primary user
                            updateForeignKeys(handle, secOldId, primaryTargetId);
                            handle.execute("DELETE FROM users WHERE id = ?", secOldId);
                            logger.info("Merged duplicate user '{}' ({}) into primary user {}", secUsername, secOldId, primaryTargetId);
                        } else {
                            // Secondary account with different password -> create unique alias
                            String aliasUsername;
                            String aliasId;
                            do {
                                aliasUsername = primaryUsername + " (legacy-" + legacyAliasIndex + ")";
                                aliasId = UserUtil.generateDeterministicUserId(aliasUsername);
                                legacyAliasIndex++;
                            } while (!aliasId.equals(secOldId) && handle.createQuery("SELECT COUNT(*) FROM users WHERE id = ?").bind(0, aliasId).mapTo(Integer.class).one() > 0);

                            if (!secOldId.equals(aliasId)) {
                                handle.execute("UPDATE users SET id = ?, username = ? WHERE id = ?",
                                        aliasId, aliasUsername, secOldId);
                                updateForeignKeys(handle, secOldId, aliasId);
                            } else {
                                handle.execute("UPDATE users SET username = ? WHERE id = ?", aliasUsername, secOldId);
                            }
                            logger.info("Migrated conflicting user '{}' ({}) to alias '{}' ({})",
                                    secUsername, secOldId, aliasUsername, aliasId);
                        }
                    }
                }
            } finally {
                handle.execute("SET REFERENTIAL_INTEGRITY TRUE");
            }
        });
    }

    public static void cascadeMigrateUserId(Handle handle, String oldId, String newId) {
        if (oldId == null || newId == null || oldId.equals(newId)) return;

        // 1. Insert new user row copying username, password, created_at from old row
        handle.execute("""
            MERGE INTO users (id, username, password, created_at) KEY(id)
            SELECT ?, username, password, created_at FROM users WHERE id = ?
        """, newId, oldId);

        // 2. Cascade foreign keys to new ID
        updateForeignKeys(handle, oldId, newId);

        // 3. Delete old user row
        handle.execute("DELETE FROM users WHERE id = ?", oldId);
    }

    public static void mergeUserInto(Handle handle, String sourceId, String targetId, String targetUsername) {
        if (sourceId == null || targetId == null || sourceId.equals(targetId)) return;

        // 1. Update display names, scout_id, version, and updated_at ONLY on records belonging to sourceId.
        // Clear author_pub_key/author_sig because SP27_REC_V1 binds scoutId into the ECDSA payload.
        if (targetUsername != null && !targetUsername.isBlank()) {
            handle.execute("UPDATE scouting_records SET scout_name = ?, scout_id = ?, author_pub_key = NULL, author_sig = NULL, version = COALESCE(version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE scout_id = ?", targetUsername, targetId, sourceId);
            handle.execute("UPDATE scout_assignments SET scout_name = ?, scout_id = ?, updated_at = CURRENT_TIMESTAMP WHERE scout_id = ?", targetUsername, targetId, sourceId);
            handle.execute("UPDATE pit_scouting_records SET scout_name = ?, scout_id = ?, version = COALESCE(version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE scout_id = ?", targetUsername, targetId, sourceId);
        } else {
            handle.execute("UPDATE scouting_records SET scout_id = ?, author_pub_key = NULL, author_sig = NULL, version = COALESCE(version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE scout_id = ?", targetId, sourceId);
            handle.execute("UPDATE scout_assignments SET scout_id = ?, updated_at = CURRENT_TIMESTAMP WHERE scout_id = ?", targetId, sourceId);
            handle.execute("UPDATE pit_scouting_records SET scout_id = ?, version = COALESCE(version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE scout_id = ?", targetId, sourceId);
        }

        // 2. Cascade all other foreign keys to target user (events, event_users, ai_settings, ai_chat_sessions, team_tags)
        updateForeignKeys(handle, sourceId, targetId);

        // 2.5 Keep persisted CRDT snapshots aligned so hydration does not roll back relational updates
        CrdtProjectionService.syncUserMigrationInCrdtSnapshots(handle, null, sourceId, targetId, targetUsername);

        // 3. Delete source user row
        handle.execute("DELETE FROM users WHERE id = ?", sourceId);
    }

    public static void updateForeignKeys(Handle handle, String oldId, String newId) {
        if (oldId == null || newId == null || oldId.equals(newId)) return;

        // 1. events (host_id)
        handle.execute("UPDATE events SET host_id = ? WHERE host_id = ?", newId, oldId);

        // 2. event_users (user_id) - handle composite key conflict
        handle.execute("DELETE FROM event_users WHERE user_id = ? AND event_id IN (SELECT event_id FROM event_users WHERE user_id = ?)", oldId, newId);
        handle.execute("UPDATE event_users SET user_id = ? WHERE user_id = ?", newId, oldId);

        // 3. scouting_records (scout_id)
        handle.execute("UPDATE scouting_records SET scout_id = ? WHERE scout_id = ?", newId, oldId);

        // 4. ai_settings (user_id) - handle composite key conflict
        handle.execute("DELETE FROM ai_settings WHERE user_id = ? AND provider IN (SELECT provider FROM ai_settings WHERE user_id = ?)", oldId, newId);
        handle.execute("UPDATE ai_settings SET user_id = ? WHERE user_id = ?", newId, oldId);

        // 5. ai_chat_sessions (user_id) - handle composite key conflict
        handle.execute("DELETE FROM ai_chat_sessions WHERE user_id = ? AND event_id IN (SELECT event_id FROM ai_chat_sessions WHERE user_id = ?)", oldId, newId);
        handle.execute("UPDATE ai_chat_sessions SET user_id = ? WHERE user_id = ?", newId, oldId);

        // 6. team_tags (created_by)
        handle.execute("UPDATE team_tags SET created_by = ? WHERE created_by = ?", newId, oldId);

        // 7. scout_assignments (scout_id)
        handle.execute("UPDATE scout_assignments SET scout_id = ? WHERE scout_id = ?", newId, oldId);

        // 8. pit_scouting_records (scout_id)
        handle.execute("UPDATE pit_scouting_records SET scout_id = ? WHERE scout_id = ?", newId, oldId);

        // 9. ai_provider_profiles (user_id) - preserve target active profile uniqueness
        int targetActiveCount = handle.createQuery("SELECT COUNT(*) FROM ai_provider_profiles WHERE user_id = ? AND is_active = TRUE")
                .bind(0, newId)
                .mapTo(Integer.class)
                .one();
        if (targetActiveCount > 0) {
            handle.execute("UPDATE ai_provider_profiles SET is_active = FALSE WHERE user_id = ?", oldId);
        }
        handle.execute("UPDATE ai_provider_profiles SET user_id = ? WHERE user_id = ?", newId, oldId);

        // 10. ai_chat_threads (user_id)
        handle.execute("UPDATE ai_chat_threads SET user_id = ? WHERE user_id = ?", newId, oldId);
    }
}
