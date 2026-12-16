import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AdvancementDetail,
  AiTurboActionResult,
  BragInfo,
  CustomFieldDefinition,
  MatchScheduleItem,
  OfficialAlliance,
  OfficialAward,
  OfficialMatch,
  OfficialRanking,
  OfficialTeamInfo,
  PitScoutingRecord,
  RankingRow,
  ScoutAssignment,
  ScoutingEvent,
  ScoutingFormData,
  ScoutingRecord,
  TeamTagItem,
} from '@sp27/types';
import type {
  BatteryAsset,
  BatteryDiagnosticReport,
  PitOpsState,
} from '@sp27/types/pitBox';
import type {
  AllianceSize,
  BracketSize,
  MatchProjection,
  PlayoffAlliance,
  PlayoffSimulationSummary,
  SwingMatchImpact,
} from '@sp27/types/playoff';
import { calculateAdvancement, buildAdvancementMap } from '@sp27/utils/analytics/advancement';
import { calculateMatchDiscrepancies, type MatchDiscrepancy } from '@sp27/utils/analytics/audit';
import { calculateEventNpOpr, type TeamNpOprResult } from '@sp27/utils/analytics/npOpr';
import {
  createPlayoffAsyncRunner,
  getAdaptiveIterations,
  type PlayoffAsyncRunner,
} from '@sp27/utils/analytics/playoffAsyncRunner';
import { getPlayoffBracketTemplate } from '@sp27/utils/analytics/playoffBracketTemplates';
import {
  buildTeamStrengthMap,
  inferPlayoffFormatFromOfficialData,
  resolveProjectedBracket,
} from '@sp27/utils/analytics/playoffEngine';
import { calcMatchPredictCycleTime } from '@sp27/utils/analytics/predictCycleTime';
import {
  calcBiobuzzEndgameScore,
  calculateRankings,
  calculateScoutReliability,
} from '@sp27/utils/analytics/rankings';
import { calculateBragIndex } from '@sp27/utils/bragIndex';
import {
  buildTeamFormulaContext,
  evaluateFormulaAst,
  parseFormula,
  validateFormulaGraph,
} from '@sp27/utils/formula';
import {
  buildClientExportCrdtSnapshot,
  createEventPackage,
  createSyncPackage,
  generateEventFileName,
  generateSyncFileName,
  parseEventPackage,
  parseSyncPackage,
  triggerFileDownload,
  validateSyncPackageSecurity,
} from '@sp27/utils/offlineSync';
import {
  diagnoseBattery,
  recommendNextBattery,
  type BatteryRecommendation,
} from '@sp27/utils/pitbox/batteryEngine';
import {
  buildTeamMatchTimeline,
  computeNextMatchStatus,
  type NextMatchCountdownStatus,
} from '@sp27/utils/pitbox/nextMatchEngine';
import {
  predictEventSchedule,
  type EventSchedulePrediction,
} from '@sp27/utils/pitbox/schedulePredictor';
import {
  signScoutingRecordWithDeviceKey,
  verifyScoutingRecordSignature,
} from '@sp27/services/scoutingSync/recordSignature';
import { computeSecurityFingerprint } from '@/adapters/prometheusCryptoShim';
import {
  getIdentityForPersona,
  resetSandboxIdentityCache,
  setActiveSandboxPersonaId,
} from '@/adapters/identityStoreShim';
import { setShimLocale } from '@/adapters/i18nShim';
import { createMergeableStore } from '@/adapters/tinybaseShim';
import type { PortalLocale } from '@/types/portal';
import {
  SANDBOX_EVENT_ID,
  SANDBOX_HOST_USER,
  SANDBOX_INVITE_CODE,
  SANDBOX_SCOUT_ALICE,
  SANDBOX_SCOUT_BOB,
  SEED_OFFICIAL_ALLIANCES,
  SEED_OFFICIAL_AWARDS,
  SEED_OFFICIAL_RANKINGS,
  SEED_OFFICIAL_TEAMS,
  createSeedAssignments,
  createSeedBatteries,
  createSeedCustomFields,
  createSeedEvent,
  createSeedOfficialMatches,
  createSeedPitOpsState,
  createSeedPitRecords,
  createSeedRecords,
  createSeedSchedule,
  createSeedTeamTags,
} from './seedTournamentData';

export type GuideTrackId = 'zero-cloud' | 'hybrid-ai';
export type SandboxDeviceRole = 'host' | 'scout' | 'pit';
export type SasVerificationStatus = 'idle' | 'pending' | 'verified';
export type QrNetworkMode = 'cloud' | 'lan';
export type TransportLinkMode = 'offline_usb' | 'lan_direct' | 'ipv6_p2p' | 'ecdh_wss_3_8s';
export type SimulatedPacketKind = 'valid' | 'conflict' | 'tampered';

async function buildSignedBioBuzzRecord(
  eventId: string,
  persona: { readonly userId: string; readonly username: string },
  recordId: string,
  input: SubmitMatchInput,
): Promise<ScoutingRecord> {
  setActiveSandboxPersonaId(persona.userId);
  const autoScore =
    input.autoBalls * 3 + (input.autoLeave ? 3 : 0) + (input.autoPark ? 5 : 0);
  const teleopBalls = input.teleopCycles.reduce((s, n) => s + n, 0);
  const teleopScore = teleopBalls * 2;
  const endgameScore = calcBiobuzzEndgameScore({
    teleopPark: input.teleopPark,
    flowerNectars: input.flowerNectars,
    flowerBottomBonusCount: input.flowerBottomBonusCount,
    flowerPollens: input.flowerPollens,
    gardenBalls: input.gardenBalls,
  });
  const predictCycleTimeSec = calcMatchPredictCycleTime(
    input.teleopCycles,
    input.teleopCycleTimestamps,
  );

  const formPayload: ScoutingFormData = {
    matchNumber: input.matchNumber,
    tournamentLevel: input.tournamentLevel ?? 'QUALIFICATION',
    matchSeries: 0,
    teamNumber: input.teamNumber,
    allianceColor: input.allianceColor,
    isBroken: input.isBroken,
    autoLeave: input.autoLeave,
    autoBalls: input.autoBalls,
    autoPark: input.autoPark,
    teleopCycles: input.teleopCycles,
    teleopMissedCycles: input.teleopMissedCycles,
    teleopCycleTimestamps: input.teleopCycleTimestamps,
    predictCycleTimeSec,
    teleopPark: input.teleopPark,
    flowerNectars: input.flowerNectars,
    flowerBottomBonusCount: input.flowerBottomBonusCount,
    flowerPollens: input.flowerPollens,
    gardenBalls: input.gardenBalls,
    flowerDescore: input.flowerDescore,
    g410EarlyFlowerFoul: input.g410EarlyFlowerFoul,
  };

  const nowIso = new Date().toISOString();
  const record: ScoutingRecord = {
    id: recordId,
    eventId,
    scoutId: persona.userId,
    scoutName: persona.username,
    matchNumber: input.matchNumber,
    teamNumber: input.teamNumber,
    autoScore,
    teleopScore,
    endgameScore,
    totalScore: autoScore + teleopScore + endgameScore,
    notes: input.notes,
    rawData: JSON.stringify(formPayload),
    syncStatus: 'PENDING',
    createdAt: nowIso,
    updatedAt: nowIso,
    isBroken: input.isBroken,
    isDeleted: false,
    version: 1,
  };
  await signScoutingRecordWithDeviceKey(record);
  return record;
}

export interface VirtualUsbFile {
  readonly id: string;
  readonly fileName: string;
  readonly kind: 'EVENT' | 'CLIENT_INFO' | 'HOST_BROADCAST_INFO';
  readonly createdAt: string;
  readonly senderName: string;
  readonly recordCount: number;
  readonly rawJson: string;
  readonly tampered: boolean;
  readonly signedWithP256: boolean;
}

export interface UsbImportReport {
  readonly fileName: string;
  readonly acceptedCount: number;
  readonly droppedRecordIds: string[];
  readonly messageZh: string;
  readonly messageEn: string;
  readonly hadSecurityRejects: boolean;
  readonly timestamp: string;
}

export interface SubmitMatchInput {
  readonly matchNumber: number;
  readonly tournamentLevel?: string;
  readonly teamNumber: number;
  readonly allianceColor: 'red' | 'blue';
  readonly isBroken: boolean;
  readonly autoBalls: number;
  readonly autoLeave: boolean;
  readonly autoPark: boolean;
  readonly teleopCycles: number[];
  readonly teleopMissedCycles: number[];
  readonly teleopCycleTimestamps: number[];
  readonly teleopPark: boolean;
  readonly flowerNectars: number;
  readonly flowerBottomBonusCount: number;
  readonly flowerPollens: number;
  readonly gardenBalls: number;
  readonly flowerDescore: boolean;
  readonly g410EarlyFlowerFoul: boolean;
  readonly notes: string;
}

export interface FormulaSandboxResult {
  readonly valid: boolean;
  readonly error?: string;
  readonly value: number | null;
  readonly teamNumber: number;
}

export interface PortalSandboxValue {
  readonly guideTrack: GuideTrackId;
  readonly setGuideTrack: (track: GuideTrackId) => void;
  readonly activeDeviceRole: SandboxDeviceRole;
  readonly setActiveDeviceRole: (role: SandboxDeviceRole) => void;

  // Core Tournament State
  readonly event: ScoutingEvent;
  readonly officialTeams: readonly OfficialTeamInfo[];
  readonly schedules: MatchScheduleItem[];
  readonly assignments: ScoutAssignment[];
  readonly officialMatches: OfficialMatch[];
  readonly records: ScoutingRecord[];
  readonly pitRecords: PitScoutingRecord[];
  readonly teamTags: TeamTagItem[];
  readonly customFields: CustomFieldDefinition[];
  readonly bannedTeams: number[];
  readonly selectedTeamNumber: number;
  readonly setSelectedTeamNumber: (teamNumber: number) => void;

  // Real Engine Computed Telemetry
  readonly npOprMap: Map<number, TeamNpOprResult>;
  readonly advancementDetails: AdvancementDetail[];
  readonly advancementMap: Map<number, AdvancementDetail>;
  readonly rankings: RankingRow[];
  readonly discrepancies: MatchDiscrepancy[];
  readonly bragByTeam: Record<number, BragInfo | undefined>;
  readonly schedulePrediction: EventSchedulePrediction;
  readonly nextMatchStatus: NextMatchCountdownStatus;
  readonly batteryDiagnostics: Record<string, BatteryDiagnosticReport>;
  readonly batteryRecommendation: BatteryRecommendation;
  readonly batteries: BatteryAsset[];
  readonly pitOpsState: PitOpsState;
  readonly crashSpikeInjected: boolean;
  readonly toggleCrashSpike: () => void;

  // Guide A: Virtual USB Offline State & Actions
  readonly usbFiles: VirtualUsbFile[];
  readonly clientMountedEvent: boolean;
  readonly lastUsbImportReport: UsbImportReport | null;
  readonly exportEventToUsb: (download?: boolean) => Promise<VirtualUsbFile>;
  readonly mountEventFromUsb: (fileId?: string) => boolean;
  readonly exportScoutInfoToUsb: (download?: boolean) => Promise<VirtualUsbFile>;
  readonly injectTamperOnUsb: (fileId: string) => void;
  readonly importUsbInfoToHost: (fileId: string) => Promise<UsbImportReport>;
  readonly exportHostBroadcastToUsb: (download?: boolean) => Promise<VirtualUsbFile>;
  readonly simulateTeammatePacket: (kind: SimulatedPacketKind) => Promise<VirtualUsbFile>;
  readonly downloadUsbFile: (fileId: string) => void;

  // Guide B: Hybrid Relay + SAS + FTC Sync State & Actions
  readonly ftcSynced: boolean;
  readonly bindFtcOfficialFeed: () => void;
  readonly qrNetworkMode: QrNetworkMode;
  readonly setQrNetworkMode: (mode: QrNetworkMode) => void;
  readonly qrPairingUrl: string;
  readonly sasCode: string;
  readonly sasStatus: SasVerificationStatus;
  readonly sasRemainingSec: number;
  readonly transportMode: TransportLinkMode;
  readonly startSasHandshake: () => Promise<void>;
  readonly confirmSasMatch: () => void;

  // Shared Domain Actions
  readonly submitMatchRecord: (input: SubmitMatchInput) => Promise<ScoutingRecord>;
  readonly updateMatchRecord: (
    recordId: string,
    patch: Partial<Pick<ScoutingRecord, 'autoScore' | 'teleopScore' | 'endgameScore' | 'notes' | 'isBroken'>>,
  ) => Promise<void>;
  readonly deleteMatchRecord: (recordId: string) => void;
  readonly upsertPitRecord: (teamNumber: number, patch: Partial<PitScoutingRecord>) => void;
  readonly toggleTeamTag: (teamNumber: number, tag: string, color?: TeamTagItem['color']) => void;
  readonly toggleBanTeam: (teamNumber: number) => void;
  readonly addCustomField: (field: Pick<CustomFieldDefinition, 'name' | 'fieldKey' | 'target' | 'fieldType' | 'formulaExpr'>) => void;
  readonly evaluateFormulaExpr: (expr: string, teamNumber?: number) => FormulaSandboxResult;

  // Pit Hub Battery Actions
  readonly runBatteryLoadTest: (batteryId: string, restV: number, loadedV: number, loadCurrentA: number) => void;
  readonly mountOrSwapBattery: (batteryId: string) => void;

  // Playoff Monte Carlo State & Actions
  readonly bracketSize: BracketSize;
  readonly setBracketSize: (size: BracketSize) => void;
  readonly allianceSize: AllianceSize;
  readonly setAllianceSize: (size: AllianceSize) => void;
  readonly playoffAlliances: PlayoffAlliance[];
  readonly projectedBracket: MatchProjection[];
  readonly playoffOverrides: Record<string, 'red' | 'blue'>;
  readonly setPlayoffOverride: (matchId: string, winner: 'red' | 'blue' | null) => void;
  readonly playoffSummary: PlayoffSimulationSummary | null;
  readonly swingMatches: SwingMatchImpact[];
  readonly playoffRunning: boolean;

  // AI Copilot Turbo Receipts
  readonly aiPersonaId: string;
  readonly setAiPersonaId: (id: string) => void;
  readonly turboReceipts: AiTurboActionResult[];
  readonly executeAiTurboActions: (
    actions: Array<
      | { type: 'add_tag'; teamNumber: number; tag: string; color?: TeamTagItem['color'] }
      | { type: 'ban_team'; teamNumber: number }
      | { type: 'unban_team'; teamNumber: number }
      | { type: 'playoff_set_match_winner'; matchId: string; winner: 'red' | 'blue' }
    >,
  ) => AiTurboActionResult[];

  readonly resetSandbox: () => void;
}

const PortalSandboxContext = createContext<PortalSandboxValue | null>(null);

export function usePortalSandbox(): PortalSandboxValue {
  const ctx = useContext(PortalSandboxContext);
  if (!ctx) {
    throw new Error('usePortalSandbox must be used within PortalSandboxProvider');
  }
  return ctx;
}

export interface PortalSandboxProviderProps {
  readonly locale: PortalLocale;
  readonly children: ReactNode;
}

export function PortalSandboxProvider({ locale, children }: PortalSandboxProviderProps) {
  const baseNowRef = useRef<number>(Date.now());
  const baseNowMs = baseNowRef.current;

  const [guideTrack, setGuideTrack] = useState<GuideTrackId>('zero-cloud');
  const [seedEpoch, setSeedEpoch] = useState(0);
  const [activeDeviceRole, setActiveDeviceRole] = useState<SandboxDeviceRole>('host');
  const [event] = useState<ScoutingEvent>(() => createSeedEvent());
  const [schedules, setSchedules] = useState<MatchScheduleItem[]>(() => createSeedSchedule(baseNowMs));
  const [assignments] = useState<ScoutAssignment[]>(() => createSeedAssignments());
  const [crashSpikeInjected, setCrashSpikeInjected] = useState(false);
  const [records, setRecords] = useState<ScoutingRecord[]>(() => createSeedRecords(baseNowMs));
  const [pitRecords, setPitRecords] = useState<PitScoutingRecord[]>(() => createSeedPitRecords());
  const [teamTags, setTeamTags] = useState<TeamTagItem[]>(() => createSeedTeamTags());
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>(() => createSeedCustomFields());
  const [bannedTeams, setBannedTeams] = useState<number[]>([28410]);
  const [selectedTeamNumber, setSelectedTeamNumber] = useState<number>(27570);
  const [batteries, setBatteries] = useState<BatteryAsset[]>(() => createSeedBatteries(baseNowMs));
  const [pitOpsState] = useState<PitOpsState>(() => createSeedPitOpsState(baseNowMs));

  // Guide A: Virtual USB state
  const [usbFiles, setUsbFiles] = useState<VirtualUsbFile[]>([]);
  const [clientMountedEvent, setClientMountedEvent] = useState(false);
  const [lastUsbImportReport, setLastUsbImportReport] = useState<UsbImportReport | null>(null);

  // Guide B: Hybrid Relay + SAS state
  const [ftcSynced, setFtcSynced] = useState(true);
  const [qrNetworkMode, setQrNetworkMode] = useState<QrNetworkMode>('cloud');
  const [sasCode, setSasCode] = useState('4829');
  const [sasStatus, setSasStatus] = useState<SasVerificationStatus>('idle');
  const [sasRemainingSec, setSasRemainingSec] = useState(60);
  const [transportMode, setTransportMode] = useState<TransportLinkMode>('offline_usb');

  // Playoff Monte Carlo state
  const [bracketSize, setBracketSize] = useState<BracketSize>(4);
  const [allianceSize, setAllianceSize] = useState<AllianceSize>(2);
  const [playoffOverrides, setPlayoffOverrides] = useState<Record<string, 'red' | 'blue'>>({});
  const [playoffSummary, setPlayoffSummary] = useState<PlayoffSimulationSummary | null>(null);
  const [swingMatches, setSwingMatches] = useState<SwingMatchImpact[]>([]);
  const [playoffRunning, setPlayoffRunning] = useState(false);

  // AI Copilot state
  const [aiPersonaId, setAiPersonaId] = useState('strategist');
  const [turboReceipts, setTurboReceipts] = useState<AiTurboActionResult[]>([]);

  // Sync `@/i18n` shim locale with live portal switcher
  useEffect(() => {
    setShimLocale(locale);
  }, [locale]);

  // Sign seeded records asynchronously with Scout Alice / Bob browser WebCrypto keys so existing records verify natively
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await getIdentityForPersona(SANDBOX_HOST_USER.userId);
      await getIdentityForPersona(SANDBOX_SCOUT_ALICE.userId);
      await getIdentityForPersona(SANDBOX_SCOUT_BOB.userId);
      if (cancelled) return;

      const signed: ScoutingRecord[] = [];
      for (const rec of createSeedRecords(baseNowMs)) {
        if (cancelled) return;
        setActiveSandboxPersonaId(rec.scoutId);
        const clone = { ...rec };
        await signScoutingRecordWithDeviceKey(clone);
        signed.push(clone);
      }
      if (!cancelled) {
        setRecords((prev) => {
          // Preserve any records user already created before mount finished
          const customOnes = prev.filter((r) => !r.id.startsWith('rec-q'));
          return [...signed, ...customOnes];
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [baseNowMs, seedEpoch]);

  // Guide B SAS 60-second timer when pending
  useEffect(() => {
    if (sasStatus !== 'pending') return;
    const timer = window.setInterval(() => {
      setSasRemainingSec((prev) => {
        if (prev <= 1) {
          setSasStatus('idle');
          return 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sasStatus]);

  const officialMatches = useMemo(
    () => (ftcSynced ? createSeedOfficialMatches(baseNowMs, crashSpikeInjected) : []),
    [baseNowMs, ftcSynced, crashSpikeInjected],
  );

  // Real Analytics Pipelines (Tier 1 & Tier 2)
  const scoutReliability = useMemo(
    () => calculateScoutReliability(records, officialMatches),
    [records, officialMatches],
  );

  const advancementDetails = useMemo(
    () =>
      calculateAdvancement(
        [...SEED_OFFICIAL_RANKINGS],
        [...SEED_OFFICIAL_ALLIANCES],
        [...SEED_OFFICIAL_AWARDS],
        officialMatches,
        4,
      ),
    [officialMatches],
  );

  const advancementMap = useMemo(
    () => buildAdvancementMap(advancementDetails),
    [advancementDetails],
  );

  const npOprMap = useMemo(
    () => calculateEventNpOpr(records, officialMatches, scoutReliability, advancementMap),
    [records, officialMatches, scoutReliability, advancementMap],
  );

  const rankings = useMemo(
    () => calculateRankings(records, officialMatches, scoutReliability, advancementMap),
    [records, officialMatches, scoutReliability, advancementMap],
  );

  const discrepancies = useMemo(
    () => calculateMatchDiscrepancies(records, officialMatches),
    [records, officialMatches],
  );

  const bragByTeam = useMemo(() => {
    const out: Record<number, BragInfo | undefined> = {};
    for (const pit of pitRecords) {
      const teamMatches = records.filter((r) => !r.isDeleted && r.teamNumber === pit.teamNumber);
      out[pit.teamNumber] = calculateBragIndex(pit, teamMatches);
    }
    return out;
  }, [pitRecords, records]);

  // Pit Hub Schedule Prediction & Battery Engine
  const schedulePrediction = useMemo(
    () =>
      predictEventSchedule({
        officialMatches,
        schedules,
        nowMs: baseNowMs,
        fallbackIntervalMin: 7,
      }),
    [officialMatches, schedules, baseNowMs],
  );

  const activeInRobotBattery = useMemo(
    () => batteries.find((b) => !b.isDeleted && b.status === 'IN_ROBOT') ?? null,
    [batteries],
  );

  const nextMatchStatus = useMemo(() => {
    const timeline = buildTeamMatchTimeline(pitOpsState.targetTeamNumber, officialMatches, schedules);
    return computeNextMatchStatus({
      nowMs: baseNowMs,
      timeline,
      opsState: pitOpsState,
      activeInRobotBattery,
      allEventOfficialMatches: officialMatches,
      allEventSchedules: schedules,
    });
  }, [pitOpsState, officialMatches, schedules, baseNowMs, activeInRobotBattery]);

  const batteryDiagnostics = useMemo(() => {
    const map: Record<string, BatteryDiagnosticReport> = {};
    for (const b of batteries) {
      map[b.id] = diagnoseBattery(b, baseNowMs);
    }
    return map;
  }, [batteries, baseNowMs]);

  const batteryRecommendation = useMemo(
    () => recommendNextBattery(batteries, baseNowMs),
    [batteries, baseNowMs],
  );

  // Playoff Monte Carlo Async Runner (real Web Worker + clean fallback)
  const playoffRunnerRef = useRef<PlayoffAsyncRunner | null>(null);

  const playoffAlliances = useMemo<PlayoffAlliance[]>(() => {
    const inferred = inferPlayoffFormatFromOfficialData({
      officialAlliances: [...SEED_OFFICIAL_ALLIANCES],
      officialMatches,
      teamCount: SEED_OFFICIAL_TEAMS.length,
    });
    const baseAlliances: PlayoffAlliance[] = inferred.alliancesFromOfficial.slice(0, bracketSize);
    while (baseAlliances.length < bracketSize) {
      const idx = baseAlliances.length + 1;
      baseAlliances.push({
        number: idx,
        teams: [
          SEED_OFFICIAL_TEAMS[(idx - 1) % SEED_OFFICIAL_TEAMS.length]?.teamNumber ?? 27570,
          SEED_OFFICIAL_TEAMS[idx % SEED_OFFICIAL_TEAMS.length]?.teamNumber ?? 11115,
        ],
      });
    }
    return baseAlliances.map((a: PlayoffAlliance) => ({
      ...a,
      teams:
        allianceSize === 3
          ? [a.teams[0] ?? null, a.teams[1] ?? null, a.teams[2] ?? 8812]
          : a.teams.slice(0, 2),
    }));
  }, [officialMatches, bracketSize, allianceSize]);

  const teamStrengthMap = useMemo(
    () => buildTeamStrengthMap(rankings, records, pitRecords),
    [rankings, records, pitRecords],
  );

  const projectedBracket = useMemo(
    () =>
      resolveProjectedBracket(
        getPlayoffBracketTemplate(bracketSize),
        playoffAlliances,
        playoffOverrides,
        {},
        teamStrengthMap,
      ),
    [bracketSize, playoffAlliances, playoffOverrides, teamStrengthMap],
  );

  useEffect(() => {
    const runner = createPlayoffAsyncRunner({ debounceMs: 60 });
    playoffRunnerRef.current = runner;
    return () => {
      runner.terminate();
      playoffRunnerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const runner = playoffRunnerRef.current;
    if (!runner) return;
    let active = true;
    setPlayoffRunning(true);

    const template = getPlayoffBracketTemplate(bracketSize);
    const seedNum = 27570 + Object.keys(playoffOverrides).length;

    runner
      .run({
        template,
        alliances: playoffAlliances,
        overrides: playoffOverrides,
        officialResults: {},
        teamStrengthMap,
        iterations: getAdaptiveIterations(),
        targetAllianceNumber: 1,
        seed: seedNum,
      })
      .then((res) => {
        if (!active || !res) return;
        setPlayoffSummary(res.simulation);
        setSwingMatches(res.swingMatches);
        setPlayoffRunning(false);
      })
      .catch(() => {
        if (active) setPlayoffRunning(false);
      });

    return () => {
      active = false;
    };
  }, [bracketSize, playoffAlliances, playoffOverrides, teamStrengthMap]);

  // Helper: build CRDT snapshot from records via tinybaseShim + offlineSync filter
  const buildFilteredSnapshotForUser = useCallback(
    (userId: string, recs: ScoutingRecord[]) => {
      const store = createMergeableStore();
      for (const r of recs) {
        store.setRow('scouting_records', r.id, {
          eventId: r.eventId,
          scoutId: r.scoutId,
          scoutName: r.scoutName,
          matchNumber: r.matchNumber,
          teamNumber: r.teamNumber,
          totalScore: r.totalScore,
        });
      }
      const rawSnapshot = store.getMergeableContent();
      return buildClientExportCrdtSnapshot(rawSnapshot, userId, event.id);
    },
    [event.id],
  );

  // Guide A Actions (Virtual USB Drive)
  const exportEventToUsb = useCallback(
    async (download = false): Promise<VirtualUsbFile> => {
      const rawJson = createEventPackage(
        event,
        { ...SANDBOX_HOST_USER, role: 'HOST' },
        schedules,
        assignments,
      );
      const fileName = generateEventFileName(event);
      const file: VirtualUsbFile = {
        id: `usb-evt-${Date.now()}`,
        fileName,
        kind: 'EVENT',
        createdAt: new Date().toISOString(),
        senderName: SANDBOX_HOST_USER.username,
        recordCount: schedules.length,
        rawJson,
        tampered: false,
        signedWithP256: false,
      };
      setUsbFiles((prev) => [file, ...prev.filter((f) => f.kind !== 'EVENT')]);
      if (download) {
        triggerFileDownload(fileName, rawJson, 'application/json');
      }
      return file;
    },
    [event, schedules, assignments],
  );

  const mountEventFromUsb = useCallback(
    (fileId?: string): boolean => {
      const target =
        (fileId ? usbFiles.find((f) => f.id === fileId) : usbFiles.find((f) => f.kind === 'EVENT')) ??
        null;
      if (!target) return false;
      const parsed = parseEventPackage(target.rawJson);
      if (parsed.schedule && parsed.schedule.length > 0) {
        setSchedules(parsed.schedule);
      }
      setClientMountedEvent(true);
      setActiveDeviceRole('scout');
      return true;
    },
    [usbFiles],
  );

  const exportScoutInfoToUsb = useCallback(
    async (download = false): Promise<VirtualUsbFile> => {
      setActiveSandboxPersonaId(SANDBOX_SCOUT_ALICE.userId);
      const myRecords = records.filter((r) => !r.isDeleted && r.scoutId === SANDBOX_SCOUT_ALICE.userId);
      const signedRecords = await Promise.all(
        myRecords.map(async (r) => {
          const clone = { ...r };
          if (!clone.authorSig) {
            await signScoutingRecordWithDeviceKey(clone);
          }
          return clone;
        }),
      );
      const crdtSnapshot = buildFilteredSnapshotForUser(SANDBOX_SCOUT_ALICE.userId, signedRecords);
      const rawJson = createSyncPackage({
        packetType: 'CLIENT_PUSH',
        eventId: event.id,
        eventName: event.name,
        sender: { ...SANDBOX_SCOUT_ALICE, role: 'SCOUT' },
        target: { recipientType: 'HOST' },
        records: signedRecords,
        teamTags: teamTags.filter((t) => t.createdBy === SANDBOX_SCOUT_ALICE.username),
        crdtSnapshot,
      });
      const fileName = generateSyncFileName({
        eventName: event.name,
        senderName: SANDBOX_SCOUT_ALICE.username,
        isHost: false,
        recordCount: signedRecords.length,
      });
      const file: VirtualUsbFile = {
        id: `usb-info-${Date.now()}`,
        fileName,
        kind: 'CLIENT_INFO',
        createdAt: new Date().toISOString(),
        senderName: SANDBOX_SCOUT_ALICE.username,
        recordCount: signedRecords.length,
        rawJson,
        tampered: false,
        signedWithP256: signedRecords.every((r) => Boolean(r.authorSig)),
      };
      setUsbFiles((prev) => [file, ...prev]);
      if (download) {
        triggerFileDownload(fileName, rawJson, 'application/json');
      }
      return file;
    },
    [records, event.id, event.name, teamTags, buildFilteredSnapshotForUser],
  );

  const injectTamperOnUsb = useCallback((fileId: string) => {
    setUsbFiles((prev) =>
      prev.map((file) => {
        if (file.id !== fileId || file.kind !== 'CLIENT_INFO') return file;
        const parsed = parseSyncPackage(file.rawJson);
        const firstRec = parsed.payload.records[0];
        if (!firstRec) return file;
        // Mutate totalScore without re-signing so ECDSA P-256 verification fails deterministically!
        firstRec.totalScore = (firstRec.totalScore || 0) + 50;
        firstRec.notes = `${firstRec.notes} [TAMPERED +50]`;
        return {
          ...file,
          tampered: true,
          rawJson: JSON.stringify(parsed, null, 2),
        };
      }),
    );
  }, []);

  const importUsbInfoToHost = useCallback(
    async (fileId: string): Promise<UsbImportReport> => {
      const target = usbFiles.find((f) => f.id === fileId);
      if (!target) {
        const empty: UsbImportReport = {
          fileName: 'missing.info',
          acceptedCount: 0,
          droppedRecordIds: [],
          messageZh: '未找到指定 USB 数据包',
          messageEn: 'Selected USB packet not found',
          hadSecurityRejects: true,
          timestamp: new Date().toISOString(),
        };
        setLastUsbImportReport(empty);
        return empty;
      }

      const pkg = parseSyncPackage(target.rawJson);
      const ownersMap = new Map<string, string>();
      for (const r of records) {
        if (r.id && r.scoutId) ownersMap.set(r.id, r.scoutId);
      }

      const sec = validateSyncPackageSecurity(pkg, event.id, true, {
        expectedHostUserId: SANDBOX_HOST_USER.userId,
        existingRecordOwners: ownersMap,
      });

      const dropped = new Set<string>(sec.droppedRecordIds);
      const verified: ScoutingRecord[] = [];
      for (const r of sec.legitimateRecords) {
        if (r.authorPubKey || r.authorSig) {
          const ok = await verifyScoutingRecordSignature(r);
          if (!ok) {
            dropped.add(r.id);
            continue;
          }
        }
        verified.push({ ...r, syncStatus: 'SYNCED' });
      }

      if (verified.length > 0) {
        setRecords((prev) => {
          const byId = new Map(prev.map((r) => [r.id, r]));
          for (const vr of verified) {
            const existing = byId.get(vr.id);
            if (!existing || vr.version >= existing.version) {
              byId.set(vr.id, vr);
            }
          }
          return Array.from(byId.values());
        });
      }

      const droppedList = Array.from(dropped);
      const report: UsbImportReport = {
        fileName: target.fileName,
        acceptedCount: verified.length,
        droppedRecordIds: droppedList,
        messageZh:
          droppedList.length > 0
            ? `ECDSA P-256 验签拦截并丢弃 ${droppedList.length} 条篡改/越权记录，已合并 ${verified.length} 条合法记录`
            : `全部 ${verified.length} 条记录通过 ECDSA P-256 与 CRDT 白名单核验并合流至主机`,
        messageEn:
          droppedList.length > 0
            ? `Intercepted & dropped ${droppedList.length} tampered/forged record(s) via ECDSA P-256; merged ${verified.length} verified record(s)`
            : `Verified ${verified.length} record(s) via ECDSA P-256 & CRDT allowlist and merged to Host`,
        hadSecurityRejects: droppedList.length > 0,
        timestamp: new Date().toISOString(),
      };
      setLastUsbImportReport(report);
      setActiveDeviceRole('host');
      return report;
    },
    [usbFiles, records, event.id],
  );

  const exportHostBroadcastToUsb = useCallback(
    async (download = false): Promise<VirtualUsbFile> => {
      const activeRecs = records.filter((r) => !r.isDeleted);
      const rawJson = createSyncPackage({
        packetType: 'HOST_BROADCAST',
        eventId: event.id,
        eventName: event.name,
        sender: { ...SANDBOX_HOST_USER, role: 'HOST' },
        target: { recipientType: 'ALL_SCOUTS' },
        records: activeRecs,
        teamTags,
        hostSessionId: `host-sess-${SANDBOX_INVITE_CODE}`,
      });
      const fileName = generateSyncFileName({
        eventName: event.name,
        senderName: SANDBOX_HOST_USER.username,
        isHost: true,
        targetName: 'ALL',
        recordCount: activeRecs.length,
      });
      const file: VirtualUsbFile = {
        id: `usb-host-bcast-${Date.now()}`,
        fileName,
        kind: 'HOST_BROADCAST_INFO',
        createdAt: new Date().toISOString(),
        senderName: SANDBOX_HOST_USER.username,
        recordCount: activeRecs.length,
        rawJson,
        tampered: false,
        signedWithP256: true,
      };
      setUsbFiles((prev) => [file, ...prev]);
      if (download) {
        triggerFileDownload(fileName, rawJson, 'application/json');
      }
      return file;
    },
    [records, event.id, event.name, teamTags],
  );

  const simulateTeammatePacket = useCallback(
    async (kind: SimulatedPacketKind): Promise<VirtualUsbFile> => {
      const stamp = Date.now();
      const baseTs = baseNowRef.current;
      const specByKind: Record<
        SimulatedPacketKind,
        { id: string; input: SubmitMatchInput; suffix: string }
      > = {
        valid: {
          id: `rec-sim-bob-valid-${stamp}`,
          suffix: 'Q6_Valid',
          input: {
            matchNumber: 6,
            tournamentLevel: 'QUALIFICATION',
            teamNumber: 9999,
            allianceColor: 'blue',
            isBroken: false,
            autoBalls: 3,
            autoLeave: true,
            autoPark: true,
            teleopCycles: [4, 3, 4, 3, 3, 2],
            teleopMissedCycles: [0, 1, 0, 0, 1, 0],
            teleopCycleTimestamps: [
              baseTs + 12_000,
              baseTs + 24_000,
              baseTs + 36_000,
              baseTs + 48_000,
              baseTs + 60_000,
              baseTs + 72_000,
            ],
            teleopPark: true,
            flowerNectars: 2,
            flowerBottomBonusCount: 1,
            flowerPollens: 2,
            gardenBalls: 2,
            flowerDescore: false,
            g410EarlyFlowerFoul: false,
            notes: 'Simulated Bob Q6 Blue #9999 signed packet',
          },
        },
        conflict: {
          id: `rec-sim-bob-conflict-${stamp}`,
          suffix: 'Q4_Conflict',
          input: {
            matchNumber: 4,
            tournamentLevel: 'QUALIFICATION',
            teamNumber: 8812,
            allianceColor: 'blue',
            isBroken: false,
            autoBalls: 6,
            autoLeave: true,
            autoPark: true,
            teleopCycles: [4, 4, 4, 4, 4, 4],
            teleopMissedCycles: [0, 0, 0, 0, 0, 0],
            teleopCycleTimestamps: [
              baseTs + 10_000,
              baseTs + 20_000,
              baseTs + 30_000,
              baseTs + 40_000,
              baseTs + 50_000,
              baseTs + 60_000,
            ],
            teleopPark: true,
            flowerNectars: 4,
            flowerBottomBonusCount: 2,
            flowerPollens: 4,
            gardenBalls: 4,
            flowerDescore: false,
            g410EarlyFlowerFoul: false,
            notes: 'Simulated Bob Q4 Blue #8812 dual-scout conflict (+score gap)',
          },
        },
        tampered: {
          id: `rec-sim-bob-tampered-${stamp}`,
          suffix: 'Q5_Tampered',
          input: {
            matchNumber: 5,
            tournamentLevel: 'QUALIFICATION',
            teamNumber: 28410,
            allianceColor: 'red',
            isBroken: false,
            autoBalls: 2,
            autoLeave: true,
            autoPark: false,
            teleopCycles: [3, 2, 3, 2, 2, 2],
            teleopMissedCycles: [1, 1, 0, 1, 0, 1],
            teleopCycleTimestamps: [
              baseTs + 14_000,
              baseTs + 28_000,
              baseTs + 42_000,
              baseTs + 56_000,
              baseTs + 70_000,
              baseTs + 84_000,
            ],
            teleopPark: false,
            flowerNectars: 1,
            flowerBottomBonusCount: 0,
            flowerPollens: 2,
            gardenBalls: 2,
            flowerDescore: false,
            g410EarlyFlowerFoul: false,
            notes: 'Simulated Bob Q5 Red #28410 baseline before tamper',
          },
        },
      };

      const spec = specByKind[kind];
      const signedRec = await buildSignedBioBuzzRecord(
        event.id,
        SANDBOX_SCOUT_BOB,
        spec.id,
        spec.input,
      );
      const crdtSnapshot = buildFilteredSnapshotForUser(SANDBOX_SCOUT_BOB.userId, [signedRec]);
      let rawJson = createSyncPackage({
        packetType: 'CLIENT_PUSH',
        eventId: event.id,
        eventName: event.name,
        sender: { ...SANDBOX_SCOUT_BOB, role: 'SCOUT' },
        target: { recipientType: 'HOST' },
        records: [signedRec],
        teamTags: [],
        crdtSnapshot,
      });

      let isTampered = false;
      if (kind === 'tampered') {
        const parsed = parseSyncPackage(rawJson);
        const rec = parsed.payload.records[0];
        if (rec) {
          rec.totalScore = (rec.totalScore || 0) + 50;
          rec.notes = `${rec.notes} [TAMPERED +50]`;
          rawJson = JSON.stringify(parsed, null, 2);
          isTampered = true;
        }
      }

      const fileName = generateSyncFileName({
        eventName: `${event.name}_${spec.suffix}`,
        senderName: SANDBOX_SCOUT_BOB.username,
        isHost: false,
        recordCount: 1,
      });
      const file: VirtualUsbFile = {
        id: `usb-sim-${kind}-${stamp}`,
        fileName,
        kind: 'CLIENT_INFO',
        createdAt: new Date().toISOString(),
        senderName: SANDBOX_SCOUT_BOB.username,
        recordCount: 1,
        rawJson,
        tampered: isTampered,
        signedWithP256: true,
      };
      setUsbFiles((prev) => [file, ...prev]);
      return file;
    },
    [event.id, event.name, buildFilteredSnapshotForUser],
  );

  const downloadUsbFile = useCallback(
    (fileId: string) => {
      const target = usbFiles.find((f) => f.id === fileId);
      if (!target) return;
      triggerFileDownload(target.fileName, target.rawJson, 'application/json');
    },
    [usbFiles],
  );

  // Guide B Actions (FTC Sync + QR + SAS)
  const bindFtcOfficialFeed = useCallback(() => {
    setFtcSynced(true);
  }, []);

  const startSasHandshake = useCallback(async () => {
    const hostId = await getIdentityForPersona(SANDBOX_HOST_USER.userId);
    const scoutId = await getIdentityForPersona(SANDBOX_SCOUT_ALICE.userId);
    const sas = await computeSecurityFingerprint(
      hostId.publicKeyHex,
      scoutId.publicKeyHex,
      event.inviteCode,
    );
    const digits = sas.replace(/[^0-9]/g, '').slice(0, 4).padEnd(4, '7');
    setSasCode(digits);
    setSasRemainingSec(60);
    setSasStatus('pending');
  }, [event.inviteCode]);

  const confirmSasMatch = useCallback(() => {
    setSasStatus('verified');
    setTransportMode(qrNetworkMode === 'lan' ? 'lan_direct' : 'ipv6_p2p');
  }, [qrNetworkMode]);

  const qrPairingUrl = useMemo(() => {
    if (qrNetworkMode === 'lan') {
      return `http://192.168.137.1:8080/#/join?code=${event.inviteCode}&lan=1`;
    }
    return `https://lucalmz.github.io/ScoutingPro27/#/join?code=${event.inviteCode}&host=${SANDBOX_HOST_USER.userId.slice(0, 8)}`;
  }, [qrNetworkMode, event.inviteCode]);

  // Shared Domain Actions
  const submitMatchRecord = useCallback(
    async (input: SubmitMatchInput): Promise<ScoutingRecord> => {
      const signed = await buildSignedBioBuzzRecord(
        event.id,
        SANDBOX_SCOUT_ALICE,
        `rec-live-q${input.matchNumber}-${input.teamNumber}-${Date.now()}`,
        input,
      );
      const newRec: ScoutingRecord = {
        ...signed,
        syncStatus: guideTrack === 'zero-cloud' ? 'PENDING' : 'SYNCED',
      };
      setRecords((prev) => [newRec, ...prev]);
      return newRec;
    },
    [event.id, guideTrack],
  );

  const updateMatchRecord = useCallback(
    async (
      recordId: string,
      patch: Partial<Pick<ScoutingRecord, 'autoScore' | 'teleopScore' | 'endgameScore' | 'notes' | 'isBroken'>>,
    ) => {
      const target = records.find((r) => r.id === recordId);
      if (!target) return;
      const nextAuto = patch.autoScore ?? target.autoScore;
      const nextTeleop = patch.teleopScore ?? target.teleopScore;
      const nextEndgame = patch.endgameScore ?? target.endgameScore;
      const updated: ScoutingRecord = {
        ...target,
        ...patch,
        autoScore: nextAuto,
        teleopScore: nextTeleop,
        endgameScore: nextEndgame,
        totalScore: nextAuto + nextTeleop + nextEndgame,
        version: target.version + 1,
        updatedAt: new Date().toISOString(),
      };
      setActiveSandboxPersonaId(updated.scoutId);
      await signScoutingRecordWithDeviceKey(updated);
      setRecords((prev) => prev.map((r) => (r.id === recordId ? updated : r)));
    },
    [records],
  );

  const deleteMatchRecord = useCallback((recordId: string) => {
    setRecords((prev) =>
      prev.map((r) =>
        r.id === recordId
          ? {
              ...r,
              isDeleted: true,
              version: r.version + 1,
              updatedAt: new Date().toISOString(),
            }
          : r,
      ),
    );
  }, []);

  const upsertPitRecord = useCallback((teamNumber: number, patch: Partial<PitScoutingRecord>) => {
    setPitRecords((prev) =>
      prev.map((p) =>
        p.teamNumber === teamNumber
          ? {
              ...p,
              ...patch,
              version: p.version + 1,
              updatedAt: new Date().toISOString(),
            }
          : p,
      ),
    );
  }, []);

  const toggleTeamTag = useCallback(
    (teamNumber: number, tag: string, color: TeamTagItem['color'] = 'blue') => {
      const trimmed = tag.trim();
      if (!trimmed) return;
      setTeamTags((prev) => {
        const exists = prev.find(
          (t) => t.teamNumber === teamNumber && t.tag.toLowerCase() === trimmed.toLowerCase(),
        );
        if (exists) {
          return prev.filter((t) => t.id !== exists.id);
        }
        return [
          ...prev,
          {
            id: `tag-${teamNumber}-${Date.now()}`,
            eventId: event.id,
            teamNumber,
            tag: trimmed,
            color,
            isPreset: false,
            createdBy: SANDBOX_HOST_USER.username,
          },
        ];
      });
    },
    [event.id],
  );

  const toggleBanTeam = useCallback((teamNumber: number) => {
    setBannedTeams((prev) =>
      prev.includes(teamNumber) ? prev.filter((t) => t !== teamNumber) : [...prev, teamNumber],
    );
  }, []);

  const addCustomField = useCallback(
    (field: Pick<CustomFieldDefinition, 'name' | 'fieldKey' | 'target' | 'fieldType' | 'formulaExpr'>) => {
      setCustomFields((prev) => [
        ...prev,
        {
          id: `cf-${Date.now()}`,
          eventId: event.id,
          target: field.target,
          phase: 'strategy',
          name: field.name,
          fieldKey: field.fieldKey,
          fieldType: field.fieldType,
          required: false,
          formulaExpr: field.formulaExpr ?? null,
          displayFormat: 'number',
          orderSeq: prev.length + 1,
          isActive: true,
        },
      ]);
    },
    [event.id],
  );

  const evaluateFormulaExpr = useCallback(
    (expr: string, teamNumber = selectedTeamNumber): FormulaSandboxResult => {
      const parsed = parseFormula(expr, 'TEAM');
      if (!parsed.valid || !parsed.ast) {
        return { valid: false, error: parsed.error || 'Parse failed', value: null, teamNumber };
      }
      const probeField: CustomFieldDefinition = {
        id: 'cf-sandbox-probe',
        eventId: event.id,
        target: 'TEAM',
        phase: 'strategy',
        name: 'Sandbox Probe',
        fieldKey: 'sandbox_probe',
        fieldType: 'formula',
        required: false,
        formulaExpr: expr,
        orderSeq: 99,
        isActive: true,
      };
      const validation = validateFormulaGraph(probeField, customFields);
      if (!validation.valid) {
        return { valid: false, error: validation.error || 'Formula graph validation failed', value: null, teamNumber };
      }

      const row = rankings.find((r) => r.teamNumber === teamNumber) ?? rankings[0];
      if (!row) {
        return { valid: true, value: null, teamNumber };
      }
      const teamPit = pitRecords.find((p) => p.teamNumber === row.teamNumber);
      const teamRecs = records.filter((r) => !r.isDeleted && r.teamNumber === row.teamNumber);
      const ctx = buildTeamFormulaContext({
        rankingRow: row,
        pitRecord: teamPit,
        matchRecords: teamRecs,
        fieldDefinitions: customFields,
      });
      const res = evaluateFormulaAst(parsed.ast, ctx, { target: 'TEAM' });
      if (res.error) {
        return { valid: false, error: res.error, value: null, teamNumber: row.teamNumber };
      }
      return { valid: true, value: res.value, teamNumber: row.teamNumber };
    },
    [selectedTeamNumber, event.id, customFields, rankings, pitRecords, records],
  );

  // Pit Hub Actions
  const runBatteryLoadTest = useCallback(
    (batteryId: string, restV: number, loadedV: number, loadCurrentA: number) => {
      const nowMs = Date.now();
      setBatteries((prev) =>
        prev.map((b) => {
          if (b.id !== batteryId) return b;
          const sagV = Math.max(0.05, restV - loadedV);
          const computedIrMOhm = Math.round((sagV / Math.max(1, loadCurrentA)) * 1000);
          return {
            ...b,
            voltageV: restV,
            loadedVoltageV: loadedV,
            loadTestCurrentA: loadCurrentA,
            internalResistanceMOhm: computedIrMOhm,
            lastMeasuredAt: nowMs,
          };
        }),
      );
    },
    [],
  );

  const mountOrSwapBattery = useCallback((batteryId: string) => {
    const nowMs = Date.now();
    setBatteries((prev) =>
      prev.map((b) => {
        if (b.id === batteryId) {
          return { ...b, status: 'IN_ROBOT', statusChangedAt: nowMs };
        }
        if (b.status === 'IN_ROBOT') {
          return { ...b, status: 'COOLDOWN', statusChangedAt: nowMs };
        }
        return b;
      }),
    );
  }, []);

  const toggleCrashSpike = useCallback(() => {
    setCrashSpikeInjected((prev) => !prev);
  }, []);

  const setPlayoffOverride = useCallback((matchId: string, winner: 'red' | 'blue' | null) => {
    setPlayoffOverrides((prev) => {
      const next = { ...prev };
      if (winner === null) {
        delete next[matchId];
      } else {
        next[matchId] = winner;
      }
      return next;
    });
  }, []);

  const executeAiTurboActions = useCallback(
    (
      actions: Array<
        | { type: 'add_tag'; teamNumber: number; tag: string; color?: TeamTagItem['color'] }
        | { type: 'ban_team'; teamNumber: number }
        | { type: 'unban_team'; teamNumber: number }
        | { type: 'playoff_set_match_winner'; matchId: string; winner: 'red' | 'blue' }
      >,
    ): AiTurboActionResult[] => {
      const executedAt = new Date().toISOString();
      const results: AiTurboActionResult[] = [];
      for (const act of actions.slice(0, 20)) {
        const id = `turbo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        if (act.type === 'add_tag') {
          toggleTeamTag(act.teamNumber, act.tag, act.color ?? 'green');
          results.push({
            id,
            type: act.type,
            status: 'success',
            summary: `Tag #${act.teamNumber}: ${act.tag}`,
            actedAsUsername: SANDBOX_HOST_USER.username,
            executedAt,
          });
        } else if (act.type === 'ban_team') {
          setBannedTeams((prev) => (prev.includes(act.teamNumber) ? prev : [...prev, act.teamNumber]));
          results.push({
            id,
            type: act.type,
            status: 'success',
            summary: `Banned #${act.teamNumber} from picklist`,
            actedAsUsername: SANDBOX_HOST_USER.username,
            executedAt,
          });
        } else if (act.type === 'unban_team') {
          setBannedTeams((prev) => prev.filter((t) => t !== act.teamNumber));
          results.push({
            id,
            type: act.type,
            status: 'success',
            summary: `Restored #${act.teamNumber} to picklist`,
            actedAsUsername: SANDBOX_HOST_USER.username,
            executedAt,
          });
        } else if (act.type === 'playoff_set_match_winner') {
          setPlayoffOverride(act.matchId, act.winner);
          results.push({
            id,
            type: act.type,
            status: 'success',
            summary: `Playoff ${act.matchId} -> ${act.winner.toUpperCase()}`,
            actedAsUsername: SANDBOX_HOST_USER.username,
            executedAt,
          });
        }
      }
      setTurboReceipts((prev) => [...results, ...prev].slice(0, 20));
      return results;
    },
    [toggleTeamTag, setPlayoffOverride],
  );

  const resetSandbox = useCallback(() => {
    const now = Date.now();
    baseNowRef.current = now;
    resetSandboxIdentityCache();
    setActiveDeviceRole('host');
    setSchedules(createSeedSchedule(now));
    setCrashSpikeInjected(false);
    setRecords(createSeedRecords(now));
    setPitRecords(createSeedPitRecords());
    setTeamTags(createSeedTeamTags());
    setCustomFields(createSeedCustomFields());
    setBannedTeams([28410]);
    setSelectedTeamNumber(27570);
    setBatteries(createSeedBatteries(now));
    setUsbFiles([]);
    setClientMountedEvent(false);
    setLastUsbImportReport(null);
    setFtcSynced(true);
    setSasStatus('idle');
    setSasRemainingSec(60);
    setTransportMode(guideTrack === 'zero-cloud' ? 'offline_usb' : 'ipv6_p2p');
    setPlayoffOverrides({});
    setTurboReceipts([]);
    setSeedEpoch((e) => e + 1);
  }, [guideTrack]);

  const value = useMemo<PortalSandboxValue>(
    () => ({
      guideTrack,
      setGuideTrack,
      activeDeviceRole,
      setActiveDeviceRole,
      event,
      officialTeams: SEED_OFFICIAL_TEAMS,
      schedules,
      assignments,
      officialMatches,
      records,
      pitRecords,
      teamTags,
      customFields,
      bannedTeams,
      selectedTeamNumber,
      setSelectedTeamNumber,
      npOprMap,
      advancementDetails,
      advancementMap,
      rankings,
      discrepancies,
      bragByTeam,
      schedulePrediction,
      nextMatchStatus,
      batteryDiagnostics,
      batteryRecommendation,
      batteries,
      pitOpsState,
      crashSpikeInjected,
      toggleCrashSpike,
      usbFiles,
      clientMountedEvent,
      lastUsbImportReport,
      exportEventToUsb,
      mountEventFromUsb,
      exportScoutInfoToUsb,
      injectTamperOnUsb,
      importUsbInfoToHost,
      exportHostBroadcastToUsb,
      simulateTeammatePacket,
      downloadUsbFile,
      ftcSynced,
      bindFtcOfficialFeed,
      qrNetworkMode,
      setQrNetworkMode,
      qrPairingUrl,
      sasCode,
      sasStatus,
      sasRemainingSec,
      transportMode,
      startSasHandshake,
      confirmSasMatch,
      submitMatchRecord,
      updateMatchRecord,
      deleteMatchRecord,
      upsertPitRecord,
      toggleTeamTag,
      toggleBanTeam,
      addCustomField,
      evaluateFormulaExpr,
      runBatteryLoadTest,
      mountOrSwapBattery,
      bracketSize,
      setBracketSize,
      allianceSize,
      setAllianceSize,
      playoffAlliances,
      projectedBracket,
      playoffOverrides,
      setPlayoffOverride,
      playoffSummary,
      swingMatches,
      playoffRunning,
      aiPersonaId,
      setAiPersonaId,
      turboReceipts,
      executeAiTurboActions,
      resetSandbox,
    }),
    [
      guideTrack,
      activeDeviceRole,
      event,
      schedules,
      assignments,
      officialMatches,
      records,
      pitRecords,
      teamTags,
      customFields,
      bannedTeams,
      selectedTeamNumber,
      npOprMap,
      advancementDetails,
      advancementMap,
      rankings,
      discrepancies,
      bragByTeam,
      schedulePrediction,
      nextMatchStatus,
      batteryDiagnostics,
      batteryRecommendation,
      batteries,
      pitOpsState,
      crashSpikeInjected,
      toggleCrashSpike,
      usbFiles,
      clientMountedEvent,
      lastUsbImportReport,
      exportEventToUsb,
      mountEventFromUsb,
      exportScoutInfoToUsb,
      injectTamperOnUsb,
      importUsbInfoToHost,
      exportHostBroadcastToUsb,
      simulateTeammatePacket,
      downloadUsbFile,
      ftcSynced,
      bindFtcOfficialFeed,
      qrNetworkMode,
      qrPairingUrl,
      sasCode,
      sasStatus,
      sasRemainingSec,
      transportMode,
      startSasHandshake,
      confirmSasMatch,
      submitMatchRecord,
      updateMatchRecord,
      deleteMatchRecord,
      upsertPitRecord,
      toggleTeamTag,
      toggleBanTeam,
      addCustomField,
      evaluateFormulaExpr,
      runBatteryLoadTest,
      mountOrSwapBattery,
      bracketSize,
      allianceSize,
      playoffAlliances,
      projectedBracket,
      playoffOverrides,
      setPlayoffOverride,
      playoffSummary,
      swingMatches,
      playoffRunning,
      aiPersonaId,
      turboReceipts,
      executeAiTurboActions,
      resetSandbox,
    ],
  );

  return <PortalSandboxContext.Provider value={value}>{children}</PortalSandboxContext.Provider>;
}
