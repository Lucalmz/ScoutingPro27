package com.bear27570.app.dao;

import com.bear27570.app.model.MatchScheduleItem;
import com.bear27570.app.model.ScoutAssignment;
import org.jdbi.v3.sqlobject.config.RegisterBeanMapper;
import org.jdbi.v3.sqlobject.customizer.Bind;
import org.jdbi.v3.sqlobject.customizer.BindBean;
import org.jdbi.v3.sqlobject.statement.SqlQuery;
import org.jdbi.v3.sqlobject.statement.SqlUpdate;

import java.util.List;

@RegisterBeanMapper(MatchScheduleItem.class)
@RegisterBeanMapper(ScoutAssignment.class)
public interface ScheduleDao {

    // --- Match Schedules ---

    @SqlQuery("SELECT * FROM match_schedules WHERE event_id = :eventId ORDER BY CASE WHEN UPPER(tournament_level) = 'QUALIFICATION' THEN 1 WHEN UPPER(tournament_level) = 'PLAYOFF' THEN 2 ELSE 3 END ASC, series ASC, match_number ASC")
    List<MatchScheduleItem> findSchedulesByEvent(@Bind("eventId") String eventId);

    @SqlQuery("SELECT * FROM match_schedules WHERE event_id = :eventId AND match_number = :matchNumber AND tournament_level = :tournamentLevel AND series = :series")
    MatchScheduleItem findScheduleMatch(@Bind("eventId") String eventId, @Bind("matchNumber") int matchNumber, @Bind("tournamentLevel") String tournamentLevel, @Bind("series") int series);

    default MatchScheduleItem findScheduleMatch(String eventId, int matchNumber, String tournamentLevel) {
        return findScheduleMatch(eventId, matchNumber, tournamentLevel, 0);
    }

    @SqlUpdate("MERGE INTO match_schedules (id, event_id, match_number, tournament_level, series, description, red1, red2, blue1, blue2, created_at) " +
               "KEY (event_id, match_number, tournament_level, series) " +
               "VALUES (:id, :eventId, :matchNumber, :tournamentLevel, :series, :description, :red1, :red2, :blue1, :blue2, CURRENT_TIMESTAMP)")
    void upsertSchedule(@BindBean MatchScheduleItem item);

    @SqlUpdate("DELETE FROM match_schedules WHERE event_id = :eventId")
    int clearSchedulesByEvent(@Bind("eventId") String eventId);

    @SqlUpdate("DELETE FROM match_schedules WHERE event_id = :eventId AND match_number = :matchNumber AND tournament_level = :tournamentLevel AND series = :series")
    int deleteScheduleMatch(@Bind("eventId") String eventId, @Bind("matchNumber") int matchNumber, @Bind("tournamentLevel") String tournamentLevel, @Bind("series") int series);

    default int deleteScheduleMatch(String eventId, int matchNumber, String tournamentLevel) {
        return deleteScheduleMatch(eventId, matchNumber, tournamentLevel, 0);
    }

    // --- Scout Assignments ---

    @SqlQuery("SELECT * FROM scout_assignments WHERE event_id = :eventId ORDER BY CASE WHEN UPPER(tournament_level) = 'QUALIFICATION' THEN 1 WHEN UPPER(tournament_level) = 'PLAYOFF' THEN 2 ELSE 3 END ASC, series ASC, match_number ASC, station ASC")
    List<ScoutAssignment> findAssignmentsByEvent(@Bind("eventId") String eventId);

    @SqlQuery("SELECT * FROM scout_assignments WHERE event_id = :eventId AND scout_id = :scoutId ORDER BY CASE WHEN UPPER(tournament_level) = 'QUALIFICATION' THEN 1 WHEN UPPER(tournament_level) = 'PLAYOFF' THEN 2 ELSE 3 END ASC, series ASC, match_number ASC")
    List<ScoutAssignment> findAssignmentsByScout(@Bind("eventId") String eventId, @Bind("scoutId") String scoutId);

    @SqlQuery("SELECT * FROM scout_assignments WHERE event_id = :eventId AND match_number = :matchNumber AND tournament_level = :tournamentLevel AND series = :series AND station = :station")
    ScoutAssignment findAssignment(@Bind("eventId") String eventId, @Bind("matchNumber") int matchNumber, @Bind("tournamentLevel") String tournamentLevel, @Bind("series") int series, @Bind("station") String station);

    default ScoutAssignment findAssignment(String eventId, int matchNumber, String tournamentLevel, String station) {
        return findAssignment(eventId, matchNumber, tournamentLevel, 0, station);
    }

    @SqlUpdate("MERGE INTO scout_assignments (id, event_id, match_number, tournament_level, series, station, team_number, scout_id, scout_name, updated_at) " +
               "KEY (event_id, match_number, tournament_level, series, station) " +
               "VALUES (:id, :eventId, :matchNumber, :tournamentLevel, :series, :station, :teamNumber, :scoutId, :scoutName, CURRENT_TIMESTAMP)")
    void upsertAssignment(@BindBean ScoutAssignment assignment);

    @SqlUpdate("DELETE FROM scout_assignments WHERE event_id = :eventId")
    int clearAssignmentsByEvent(@Bind("eventId") String eventId);

    @SqlUpdate("DELETE FROM scout_assignments WHERE event_id = :eventId AND match_number = :matchNumber AND tournament_level = :tournamentLevel AND series = :series")
    int deleteAssignmentsByMatch(@Bind("eventId") String eventId, @Bind("matchNumber") int matchNumber, @Bind("tournamentLevel") String tournamentLevel, @Bind("series") int series);

    default int deleteAssignmentsByMatch(String eventId, int matchNumber, String tournamentLevel) {
        return deleteAssignmentsByMatch(eventId, matchNumber, tournamentLevel, 0);
    }
}
