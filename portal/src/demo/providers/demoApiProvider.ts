import type {
  AdvancementDetail,
  CreateEventResponse,
  CustomFieldDefinition,
  CustomTurnConfig,
  LoginRequest,
  LoginResponse,
  MatchScheduleItem,
  OfficialAlliance,
  OfficialAward,
  OfficialMatch,
  OfficialRanking,
  OfficialTeamInfo,
  PitScoutingRecord,
  ScoutAssignment,
  ScoutingEvent,
  ScoutingRecord,
  TeamTagItem,
  User,
} from '@sp27/types';
import { ApiError } from '@sp27/utils/errorHelper';
import {
  DEMO_EVENT_ID,
  DEMO_HOST_USER,
  DEMO_OFFICIAL_ALLIANCES,
  DEMO_OFFICIAL_AWARDS,
  DEMO_OFFICIAL_RANKINGS,
  DEMO_SCOUT_ALICE,
  DEMO_SCOUT_BOB,
  createDemoAdvancement,
  createDemoOfficialMatches,
  createDemoOfficialTeams,
  createDemoSeedAssignments,
  createDemoSeedCustomFields,
  createDemoSeedEvent,
  createDemoSeedPitRecords,
  createDemoSeedRecords,
  createDemoSeedSchedule,
  createDemoSeedTeamTags,
} from './demoSeedData';

export { ApiError };

export class LocalApiTimeoutError extends Error {
  constructor(path: string, timeoutMs: number) {
    super(`Request timeout (${path} > ${timeoutMs}ms)`);
    this.name = 'LocalApiTimeoutError';
  }
}

export interface EventMemberItem {
  id: string;
  username: string;
  host?: boolean;
  role?: string;
}

export interface UpdateProfileParams {
  newUsername?: string;
  oldPassword?: string;
  newPassword?: string;
  newId?: string;
}

export interface MergeUserParams {
  targetUsername: string;
  targetPassword: string;
}

export interface WebRtcTicketResponse {
  ticket: string;
  expiresIn: number;
}

export interface WebRtcVerifyTicketResponse {
  valid: boolean;
  userId?: string;
  username?: string;
  eventId?: string;
  error?: string;
}

interface DemoDbState {
  currentUser: User;
  events: ScoutingEvent[];
  recordsByEvent: Map<string, ScoutingRecord[]>;
  pitRecordsByEvent: Map<string, PitScoutingRecord[]>;
  officialTeamsByEvent: Map<string, OfficialTeamInfo[]>;
  schedulesByEvent: Map<string, MatchScheduleItem[]>;
  assignmentsByEvent: Map<string, ScoutAssignment[]>;
  tagsByEvent: Map<string, TeamTagItem[]>;
  customFieldsByEvent: Map<string, CustomFieldDefinition[]>;
  bannedTeamsByEvent: Map<string, number[]>;
  membersByEvent: Map<string, EventMemberItem[]>;
  officialMatches: OfficialMatch[];
  officialRankings: OfficialRanking[];
  officialAlliances: OfficialAlliance[];
  officialAwards: OfficialAward[];
  advancement: AdvancementDetail[];
}

function createInitialDbState(): DemoDbState {
  const baseNowMs = Date.now();
  const seedEvent = createDemoSeedEvent();
  const officialMatches = createDemoOfficialMatches(baseNowMs);
  const officialTeams = createDemoOfficialTeams();

  return {
    currentUser: { ...DEMO_HOST_USER },
    events: [seedEvent],
    recordsByEvent: new Map([[DEMO_EVENT_ID, createDemoSeedRecords(baseNowMs)]]),
    pitRecordsByEvent: new Map([[DEMO_EVENT_ID, createDemoSeedPitRecords()]]),
    officialTeamsByEvent: new Map([[DEMO_EVENT_ID, officialTeams]]),
    schedulesByEvent: new Map([[DEMO_EVENT_ID, createDemoSeedSchedule(baseNowMs)]]),
    assignmentsByEvent: new Map([[DEMO_EVENT_ID, createDemoSeedAssignments()]]),
    tagsByEvent: new Map([[DEMO_EVENT_ID, createDemoSeedTeamTags()]]),
    customFieldsByEvent: new Map([[DEMO_EVENT_ID, createDemoSeedCustomFields()]]),
    bannedTeamsByEvent: new Map([[DEMO_EVENT_ID, [28410]]]),
    membersByEvent: new Map([
      [
        DEMO_EVENT_ID,
        [
          { id: DEMO_HOST_USER.id, username: DEMO_HOST_USER.username, host: true, role: 'host' },
          { id: DEMO_SCOUT_ALICE.userId, username: DEMO_SCOUT_ALICE.username, host: false, role: 'scout' },
          { id: DEMO_SCOUT_BOB.userId, username: DEMO_SCOUT_BOB.username, host: false, role: 'scout' },
        ],
      ],
    ]),
    officialMatches,
    officialRankings: [...DEMO_OFFICIAL_RANKINGS],
    officialAlliances: [...DEMO_OFFICIAL_ALLIANCES],
    officialAwards: [...DEMO_OFFICIAL_AWARDS],
    advancement: createDemoAdvancement(officialMatches),
  };
}

let db: DemoDbState = createInitialDbState();

export function resetDemoDatabase(): void {
  db = createInitialDbState();
}

export function isStaticCloudHost(): boolean {
  return false;
}

// --- User ---
export async function checkUserExists(username: string): Promise<{ exists: boolean }> {
  return { exists: username.trim() === db.currentUser.username };
}

export async function login(body: LoginRequest): Promise<LoginResponse> {
  const name = (body.username || DEMO_HOST_USER.username).trim();
  const user: LoginResponse = {
    id: name === DEMO_HOST_USER.username ? DEMO_HOST_USER.id : `demo-${Date.now().toString(36)}`,
    username: name,
    token: `demo-token-${Date.now().toString(36)}`,
  };
  db.currentUser = user;
  return user;
}

export async function register(body: LoginRequest): Promise<User> {
  return await login(body);
}

export async function verifyToken(_token: string): Promise<{
  valid: boolean;
  userId: string;
  username: string;
  token?: string;
}> {
  return {
    valid: true,
    userId: db.currentUser.id,
    username: db.currentUser.username,
    token: db.currentUser.token,
  };
}

export async function renameUser(
  paramsOrUsername: string | UpdateProfileParams,
  maybeNewId?: string,
): Promise<LoginResponse> {
  const body: UpdateProfileParams =
    typeof paramsOrUsername === 'string'
      ? { newUsername: paramsOrUsername, newId: maybeNewId }
      : paramsOrUsername;
  const nextName = (body.newUsername || db.currentUser.username).trim();
  db.currentUser = {
    id: db.currentUser.id || body.newId || DEMO_HOST_USER.id,
    username: nextName,
    token: db.currentUser.token || 'demo-host-token',
  };
  return {
    id: db.currentUser.id,
    username: db.currentUser.username,
    token: db.currentUser.token || 'demo-host-token',
  };
}

export async function mergeUser(params: MergeUserParams): Promise<LoginResponse> {
  return await renameUser({ newUsername: params.targetUsername });
}

export async function migrateScoutRecords(
  eventId: string,
  oldScoutId: string,
  newScoutId: string,
  newScoutName: string,
): Promise<void> {
  const list = db.recordsByEvent.get(eventId) ?? [];
  for (const r of list) {
    if (r.scoutId === oldScoutId) {
      r.scoutId = newScoutId;
      r.scoutName = newScoutName;
    }
  }
}

// --- Events ---
export async function listEvents(_userId: string): Promise<ScoutingEvent[]> {
  return db.events.map((e) => ({ ...e }));
}

export async function createEvent(body: { name: string }): Promise<CreateEventResponse> {
  const code = 'DM' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const id = `evt-${code.toLowerCase()}`;
  const evt: ScoutingEvent = {
    id,
    name: body.name.trim() || `Demo ${code}`,
    inviteCode: code,
    hostId: db.currentUser.id,
  };
  db.events.push(evt);
  return { id, inviteCode: code };
}

export async function checkEventExists(inviteCode: string): Promise<{ exists: boolean }> {
  const code = inviteCode.trim().toUpperCase();
  return { exists: db.events.some((e) => e.inviteCode.toUpperCase() === code) };
}

export async function joinEvent(
  inviteCode: string,
  _options?: { allowOfflineStub?: boolean },
): Promise<ScoutingEvent> {
  const code = inviteCode.trim().toUpperCase();
  const existing = db.events.find((e) => e.inviteCode.toUpperCase() === code);
  if (existing) return { ...existing };
  const evt: ScoutingEvent = {
    id: `evt-${code.toLowerCase()}`,
    name: `Event ${code}`,
    inviteCode: code,
    hostId: db.currentUser.id,
  };
  db.events.push(evt);
  return evt;
}

export async function deleteEvent(eventId: string): Promise<void> {
  db.events = db.events.filter((e) => e.id !== eventId);
  db.recordsByEvent.delete(eventId);
  db.pitRecordsByEvent.delete(eventId);
  db.schedulesByEvent.delete(eventId);
  db.assignmentsByEvent.delete(eventId);
  db.tagsByEvent.delete(eventId);
  db.customFieldsByEvent.delete(eventId);
  db.bannedTeamsByEvent.delete(eventId);
}

export async function fetchEventMembers(eventId: string): Promise<EventMemberItem[]> {
  return [...(db.membersByEvent.get(eventId) ?? [])];
}

export async function addEventMember(
  eventId: string,
  userId: string,
  username?: string,
): Promise<void> {
  const list = db.membersByEvent.get(eventId) ?? [];
  if (!list.some((m) => m.id === userId)) {
    list.push({ id: userId, username: username || userId, role: 'scout' });
    db.membersByEvent.set(eventId, list);
  }
}

export async function removeEventMember(eventId: string, userId: string): Promise<void> {
  const list = db.membersByEvent.get(eventId) ?? [];
  db.membersByEvent.set(
    eventId,
    list.filter((m) => m.id !== userId),
  );
}

export async function syncExternalEvent(event: ScoutingEvent): Promise<ScoutingEvent> {
  const idx = db.events.findIndex((e) => e.id === event.id);
  if (idx >= 0) db.events[idx] = { ...event };
  else db.events.push({ ...event });
  return { ...event };
}

export async function updateEventFtcConfig(
  eventId: string,
  ftcYear: number | null,
  ftcEventCode: string | null,
): Promise<void> {
  const target = db.events.find((e) => e.id === eventId);
  if (target) {
    target.ftcYear = ftcYear ?? undefined;
    target.ftcEventCode = ftcEventCode ?? undefined;
  }
}

export async function updateEventTurnConfig(
  _eventId: string,
  _config: CustomTurnConfig | null,
): Promise<{ hasCustomTurn: boolean; customTurnConfig: CustomTurnConfig | null }> {
  return { hasCustomTurn: false, customTurnConfig: null };
}

export async function fetchBannedTeams(eventId: string): Promise<number[]> {
  return [...(db.bannedTeamsByEvent.get(eventId) ?? [])];
}

export async function banTeam(eventId: string, teamNumber: number): Promise<void> {
  const list = db.bannedTeamsByEvent.get(eventId) ?? [];
  if (!list.includes(teamNumber)) {
    db.bannedTeamsByEvent.set(eventId, [...list, teamNumber]);
  }
}

export async function unbanTeam(eventId: string, teamNumber: number): Promise<void> {
  const list = db.bannedTeamsByEvent.get(eventId) ?? [];
  db.bannedTeamsByEvent.set(
    eventId,
    list.filter((t) => t !== teamNumber),
  );
}

// --- Records ---
export async function listRecords(eventId: string): Promise<ScoutingRecord[]> {
  return (db.recordsByEvent.get(eventId) ?? []).map((r) => ({ ...r }));
}

export async function saveRecord(record: ScoutingRecord): Promise<void> {
  const eid = record.eventId || DEMO_EVENT_ID;
  const list = db.recordsByEvent.get(eid) ?? [];
  const idx = list.findIndex((r) => r.id === record.id);
  const copy: ScoutingRecord = { ...record, syncStatus: 'SYNCED' };
  if (idx >= 0) list[idx] = copy;
  else list.push(copy);
  db.recordsByEvent.set(eid, list);
}

export async function syncRecords(records: ScoutingRecord[]): Promise<void> {
  for (const rec of records) {
    await saveRecord(rec);
  }
}

export async function getPendingRecords(_eventId: string): Promise<ScoutingRecord[]> {
  return [];
}

export async function markRecordsSynced(ids: string[]): Promise<void> {
  const idSet = new Set(ids);
  for (const list of db.recordsByEvent.values()) {
    for (const rec of list) {
      if (idSet.has(rec.id)) rec.syncStatus = 'SYNCED';
    }
  }
}

// --- FTC Official Data (In-Memory Demo Provider) ---
export async function fetchFtcMatches(
  _season: number,
  _eventCode: string,
  _tournamentLevel?: string,
): Promise<OfficialMatch[]> {
  return db.officialMatches.map((m) => ({
    ...m,
    scores: m.scores
      ? { red: { ...m.scores.red }, blue: { ...m.scores.blue } }
      : null,
    teams: m.teams.map((t) => ({ ...t })),
  }));
}

export async function fetchFtcScores(
  _season: number,
  _eventCode: string,
  _tournamentLevel?: string,
): Promise<unknown[]> {
  return [];
}

export async function fetchFtcRankings(
  _season: number,
  _eventCode: string,
): Promise<OfficialRanking[]> {
  return db.officialRankings.map((r) => ({ ...r }));
}

export async function fetchFtcAwards(
  _season: number,
  _eventCode: string,
): Promise<OfficialAward[]> {
  return db.officialAwards.map((a) => ({ ...a }));
}

export async function fetchFtcAlliances(
  _season: number,
  _eventCode: string,
): Promise<OfficialAlliance[]> {
  return db.officialAlliances.map((a) => ({ ...a }));
}

export async function fetchFtcAdvancement(
  _season: number,
  _eventCode: string,
): Promise<AdvancementDetail[]> {
  return db.advancement.map((d) => ({ ...d, breakdown: { ...d.breakdown } }));
}

export async function fetchFtcTeams(
  _season: number,
  _eventCode: string,
): Promise<OfficialTeamInfo[]> {
  return [...(db.officialTeamsByEvent.get(DEMO_EVENT_ID) ?? [])];
}

// --- Custom Team Tags ---
export async function fetchEventTags(eventId: string): Promise<TeamTagItem[]> {
  return (db.tagsByEvent.get(eventId) ?? []).map((t) => ({ ...t }));
}

export async function addTeamTag(
  eventId: string,
  teamNumber: number,
  tag: string,
  color?: string,
  isPreset?: boolean,
): Promise<TeamTagItem> {
  const list = db.tagsByEvent.get(eventId) ?? [];
  const existing = list.find(
    (t) => t.teamNumber === teamNumber && t.tag.toLowerCase() === tag.trim().toLowerCase(),
  );
  if (existing) return { ...existing };
  const item: TeamTagItem = {
    id: `tag-${teamNumber}-${Date.now().toString(36)}`,
    eventId,
    teamNumber,
    tag: tag.trim(),
    color: (color as TeamTagItem['color']) || 'blue',
    isPreset: Boolean(isPreset),
    createdBy: db.currentUser.username,
    createdAt: new Date().toISOString(),
  };
  list.push(item);
  db.tagsByEvent.set(eventId, list);
  return { ...item };
}

export async function deleteTeamTag(
  eventId: string,
  teamNumber: number,
  tag: string,
): Promise<void> {
  const list = db.tagsByEvent.get(eventId) ?? [];
  const target = tag.trim().toLowerCase();
  db.tagsByEvent.set(
    eventId,
    list.filter((t) => !(t.teamNumber === teamNumber && t.tag.toLowerCase() === target)),
  );
}

// --- WebRTC Handshake Stubs (Zero Sync Kernel) ---
export async function createWebRtcTicket(
  _eventId: string,
  _ecdhPublicKey: string,
): Promise<WebRtcTicketResponse> {
  return { ticket: 'demo-disabled', expiresIn: 0 };
}

export async function verifyWebRtcTicket(
  _ticket: string,
  _eventId: string,
  _ecdhPublicKey: string,
): Promise<WebRtcVerifyTicketResponse> {
  return { valid: false, error: 'Sync kernel omitted in Demo mode' };
}

// --- Match Schedule & Scout Assignments ---
export async function fetchEventSchedule(
  eventId: string,
): Promise<{ schedules: MatchScheduleItem[]; assignments: ScoutAssignment[] }> {
  return {
    schedules: (db.schedulesByEvent.get(eventId) ?? []).map((s) => ({ ...s })),
    assignments: (db.assignmentsByEvent.get(eventId) ?? []).map((a) => ({ ...a })),
  };
}

export async function saveScheduleBatch(
  eventId: string,
  items: MatchScheduleItem[],
  replace = false,
  assignments?: ScoutAssignment[],
): Promise<{ success: boolean; count: number }> {
  const normalized = items.map((s) => ({ ...s, eventId }));
  if (replace) {
    db.schedulesByEvent.set(eventId, normalized);
  } else {
    const existing = db.schedulesByEvent.get(eventId) ?? [];
    db.schedulesByEvent.set(eventId, [...existing, ...normalized]);
  }
  if (assignments !== undefined) {
    db.assignmentsByEvent.set(
      eventId,
      assignments.map((a) => ({ ...a, eventId })),
    );
  }
  return { success: true, count: normalized.length };
}

export async function clearEventSchedule(eventId: string): Promise<{ success: boolean }> {
  db.schedulesByEvent.set(eventId, []);
  db.assignmentsByEvent.set(eventId, []);
  return { success: true };
}

export async function saveScoutAssignments(
  eventId: string,
  assignments: ScoutAssignment[],
): Promise<{ success: boolean; count: number }> {
  const next = assignments.map((a) => ({ ...a, eventId }));
  db.assignmentsByEvent.set(eventId, next);
  return { success: true, count: next.length };
}

// --- Pit Scouting & Official Teams ---
export async function fetchPitRecords(
  eventId: string,
): Promise<{ records: PitScoutingRecord[]; officialTeams: OfficialTeamInfo[] }> {
  return {
    records: (db.pitRecordsByEvent.get(eventId) ?? []).map((r) => ({ ...r })),
    officialTeams: (db.officialTeamsByEvent.get(eventId) ?? []).map((t) => ({ ...t })),
  };
}

export async function savePitRecord(
  eventId: string,
  record: PitScoutingRecord,
): Promise<{ success: boolean; record: PitScoutingRecord }> {
  const list = db.pitRecordsByEvent.get(eventId) ?? [];
  const next: PitScoutingRecord = {
    ...record,
    eventId,
    syncStatus: 'SYNCED',
    updatedAt: new Date().toISOString(),
  };
  const idx = list.findIndex((r) => r.teamNumber === next.teamNumber || r.id === next.id);
  if (idx >= 0) list[idx] = next;
  else list.push(next);
  db.pitRecordsByEvent.set(eventId, list);
  return { success: true, record: { ...next } };
}

export async function syncPitRecordsBatch(
  eventId: string,
  records: PitScoutingRecord[],
): Promise<{ success: boolean; count: number }> {
  for (const r of records) {
    await savePitRecord(eventId, r);
  }
  return { success: true, count: records.length };
}

export async function syncOfficialTeams(
  eventId: string,
  teams: OfficialTeamInfo[],
): Promise<{ success: boolean; count: number }> {
  db.officialTeamsByEvent.set(
    eventId,
    teams.map((t) => ({ ...t, eventId })),
  );
  return { success: true, count: teams.length };
}

export async function fetchOfficialTeams(eventId: string): Promise<OfficialTeamInfo[]> {
  return (db.officialTeamsByEvent.get(eventId) ?? []).map((t) => ({ ...t }));
}

export async function uploadPitPhoto(
  _eventId: string,
  key: string,
  _dataUrl: string,
): Promise<{ success: boolean; key: string; url: string }> {
  return { success: true, key, url: '' };
}

export async function deletePitPhoto(_eventId: string, _key: string): Promise<void> {
  // No-op in demo
}

// --- Custom Fields API ---
export async function fetchCustomFields(eventId: string): Promise<CustomFieldDefinition[]> {
  return (db.customFieldsByEvent.get(eventId) ?? []).map((f) => ({ ...f }));
}

export async function createCustomField(
  eventId: string,
  def: Partial<CustomFieldDefinition>,
): Promise<CustomFieldDefinition> {
  const list = db.customFieldsByEvent.get(eventId) ?? [];
  const created: CustomFieldDefinition = {
    id: def.id || `cf-${Date.now().toString(36)}`,
    eventId,
    target: def.target || 'MATCH',
    phase: def.phase || 'teleop',
    name: def.name || 'Custom Field',
    fieldKey: def.fieldKey || `field_${Date.now().toString(36)}`,
    fieldType: def.fieldType || 'number',
    required: Boolean(def.required),
    defaultVal: def.defaultVal ?? null,
    optionsJson: def.optionsJson ?? null,
    options: def.options,
    minVal: def.minVal ?? null,
    maxVal: def.maxVal ?? null,
    stepVal: def.stepVal ?? null,
    unit: def.unit ?? null,
    description: def.description ?? null,
    configJson: def.configJson ?? null,
    config: def.config,
    formulaExpr: def.formulaExpr ?? null,
    aggregationMode: def.aggregationMode ?? 'avg',
    displayFormat: def.displayFormat ?? 'number',
    dependenciesJson: def.dependenciesJson ?? null,
    orderSeq: typeof def.orderSeq === 'number' ? def.orderSeq : list.length + 1,
    isActive: def.isActive !== false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  list.push(created);
  db.customFieldsByEvent.set(eventId, list);
  return { ...created };
}

export async function updateCustomField(
  eventId: string,
  id: string,
  def: Partial<CustomFieldDefinition>,
): Promise<CustomFieldDefinition> {
  const list = db.customFieldsByEvent.get(eventId) ?? [];
  const idx = list.findIndex((f) => f.id === id);
  const existing = idx >= 0 ? list[idx]! : await createCustomField(eventId, { ...def, id });
  const updated: CustomFieldDefinition = {
    ...existing,
    ...def,
    id,
    eventId,
    updatedAt: new Date().toISOString(),
  };
  if (idx >= 0) list[idx] = updated;
  db.customFieldsByEvent.set(eventId, list);
  return { ...updated };
}

export async function deleteCustomField(
  eventId: string,
  id: string,
): Promise<{ success: boolean; id: string }> {
  const list = db.customFieldsByEvent.get(eventId) ?? [];
  db.customFieldsByEvent.set(
    eventId,
    list.filter((f) => f.id !== id),
  );
  return { success: true, id };
}

export async function getNetworkInfo(): Promise<null> {
  return null;
}

export async function uploadDevLogBatch(
  _source: string,
  _entries: string[],
): Promise<{ success: boolean; written: number }> {
  return { success: false, written: 0 };
}
