import type { BracketSize, PlayoffBracketNode } from '@/types/playoff'

function buildFourAllianceTemplate(): PlayoffBracketNode[] {
  return [
    {
      id: 'M1',
      label: 'Match 1',
      roundLabel: 'Upper R1',
      bracket: 'upper',
      round: 1,
      order: 1,
      redSource: { type: 'seed', seed: 1 },
      blueSource: { type: 'seed', seed: 4 },
      winnerTo: { matchId: 'M3', slot: 'red' },
      loserTo: { matchId: 'M4', slot: 'red' }
    },
    {
      id: 'M2',
      label: 'Match 2',
      roundLabel: 'Upper R1',
      bracket: 'upper',
      round: 1,
      order: 2,
      redSource: { type: 'seed', seed: 2 },
      blueSource: { type: 'seed', seed: 3 },
      winnerTo: { matchId: 'M3', slot: 'blue' },
      loserTo: { matchId: 'M4', slot: 'blue' }
    },
    {
      id: 'M3',
      label: 'Match 3',
      roundLabel: 'Upper Final',
      bracket: 'upper',
      round: 2,
      order: 3,
      redSource: { type: 'winner', matchId: 'M1' },
      blueSource: { type: 'winner', matchId: 'M2' },
      winnerTo: { matchId: 'M6', slot: 'red' },
      loserTo: { matchId: 'M5', slot: 'red' }
    },
    {
      id: 'M4',
      label: 'Match 4',
      roundLabel: 'Lower R1',
      bracket: 'lower',
      round: 2,
      order: 4,
      redSource: { type: 'loser', matchId: 'M1' },
      blueSource: { type: 'loser', matchId: 'M2' },
      winnerTo: { matchId: 'M5', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M5',
      label: 'Match 5',
      roundLabel: 'Lower Final',
      bracket: 'lower',
      round: 3,
      order: 5,
      redSource: { type: 'loser', matchId: 'M3' },
      blueSource: { type: 'winner', matchId: 'M4' },
      winnerTo: { matchId: 'M6', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M6',
      label: 'Final 1',
      roundLabel: 'Grand Final 1',
      bracket: 'finals',
      round: 4,
      order: 6,
      redSource: { type: 'winner', matchId: 'M3' },
      blueSource: { type: 'winner', matchId: 'M5' },
      winnerTo: null,
      loserTo: null
    },
    {
      id: 'M7',
      label: 'Final Reset',
      roundLabel: 'Bracket Reset',
      bracket: 'finals',
      round: 5,
      order: 7,
      isReset: true,
      redSource: { type: 'winner', matchId: 'M3' },
      blueSource: { type: 'winner', matchId: 'M5' },
      winnerTo: null,
      loserTo: null
    }
  ]
}

function buildSixAllianceTemplate(): PlayoffBracketNode[] {
  return [
    {
      id: 'M1',
      label: 'Match 1',
      roundLabel: 'Upper R1',
      bracket: 'upper',
      round: 1,
      order: 1,
      redSource: { type: 'seed', seed: 4 },
      blueSource: { type: 'seed', seed: 5 },
      winnerTo: { matchId: 'M3', slot: 'blue' },
      loserTo: { matchId: 'M6', slot: 'red' }
    },
    {
      id: 'M2',
      label: 'Match 2',
      roundLabel: 'Upper R1',
      bracket: 'upper',
      round: 1,
      order: 2,
      redSource: { type: 'seed', seed: 3 },
      blueSource: { type: 'seed', seed: 6 },
      winnerTo: { matchId: 'M4', slot: 'blue' },
      loserTo: { matchId: 'M5', slot: 'red' }
    },
    {
      id: 'M3',
      label: 'Match 3',
      roundLabel: 'Upper R2',
      bracket: 'upper',
      round: 2,
      order: 3,
      redSource: { type: 'seed', seed: 1 },
      blueSource: { type: 'winner', matchId: 'M1' },
      winnerTo: { matchId: 'M7', slot: 'red' },
      loserTo: { matchId: 'M5', slot: 'blue' }
    },
    {
      id: 'M4',
      label: 'Match 4',
      roundLabel: 'Upper R2',
      bracket: 'upper',
      round: 2,
      order: 4,
      redSource: { type: 'seed', seed: 2 },
      blueSource: { type: 'winner', matchId: 'M2' },
      winnerTo: { matchId: 'M7', slot: 'blue' },
      loserTo: { matchId: 'M6', slot: 'blue' }
    },
    {
      id: 'M5',
      label: 'Match 5',
      roundLabel: 'Lower R2',
      bracket: 'lower',
      round: 3,
      order: 5,
      redSource: { type: 'loser', matchId: 'M2' },
      blueSource: { type: 'loser', matchId: 'M3' },
      winnerTo: { matchId: 'M8', slot: 'red' },
      loserTo: null
    },
    {
      id: 'M6',
      label: 'Match 6',
      roundLabel: 'Lower R2',
      bracket: 'lower',
      round: 3,
      order: 6,
      redSource: { type: 'loser', matchId: 'M1' },
      blueSource: { type: 'loser', matchId: 'M4' },
      winnerTo: { matchId: 'M8', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M7',
      label: 'Match 7',
      roundLabel: 'Upper Final',
      bracket: 'upper',
      round: 4,
      order: 7,
      redSource: { type: 'winner', matchId: 'M3' },
      blueSource: { type: 'winner', matchId: 'M4' },
      winnerTo: { matchId: 'M10', slot: 'red' },
      loserTo: { matchId: 'M9', slot: 'red' }
    },
    {
      id: 'M8',
      label: 'Match 8',
      roundLabel: 'Lower R3',
      bracket: 'lower',
      round: 4,
      order: 8,
      redSource: { type: 'winner', matchId: 'M5' },
      blueSource: { type: 'winner', matchId: 'M6' },
      winnerTo: { matchId: 'M9', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M9',
      label: 'Match 9',
      roundLabel: 'Lower Final',
      bracket: 'lower',
      round: 5,
      order: 9,
      redSource: { type: 'loser', matchId: 'M7' },
      blueSource: { type: 'winner', matchId: 'M8' },
      winnerTo: { matchId: 'M10', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M10',
      label: 'Final 1',
      roundLabel: 'Grand Final 1',
      bracket: 'finals',
      round: 6,
      order: 10,
      redSource: { type: 'winner', matchId: 'M7' },
      blueSource: { type: 'winner', matchId: 'M9' },
      winnerTo: null,
      loserTo: null
    },
    {
      id: 'M11',
      label: 'Final Reset',
      roundLabel: 'Bracket Reset',
      bracket: 'finals',
      round: 7,
      order: 11,
      isReset: true,
      redSource: { type: 'winner', matchId: 'M7' },
      blueSource: { type: 'winner', matchId: 'M9' },
      winnerTo: null,
      loserTo: null
    }
  ]
}

function buildEightAllianceTemplate(): PlayoffBracketNode[] {
  return [
    {
      id: 'M1',
      label: 'Match 1',
      roundLabel: 'Upper R1',
      bracket: 'upper',
      round: 1,
      order: 1,
      redSource: { type: 'seed', seed: 1 },
      blueSource: { type: 'seed', seed: 8 },
      winnerTo: { matchId: 'M7', slot: 'red' },
      loserTo: { matchId: 'M5', slot: 'red' }
    },
    {
      id: 'M2',
      label: 'Match 2',
      roundLabel: 'Upper R1',
      bracket: 'upper',
      round: 1,
      order: 2,
      redSource: { type: 'seed', seed: 4 },
      blueSource: { type: 'seed', seed: 5 },
      winnerTo: { matchId: 'M7', slot: 'blue' },
      loserTo: { matchId: 'M5', slot: 'blue' }
    },
    {
      id: 'M3',
      label: 'Match 3',
      roundLabel: 'Upper R1',
      bracket: 'upper',
      round: 1,
      order: 3,
      redSource: { type: 'seed', seed: 2 },
      blueSource: { type: 'seed', seed: 7 },
      winnerTo: { matchId: 'M8', slot: 'red' },
      loserTo: { matchId: 'M6', slot: 'red' }
    },
    {
      id: 'M4',
      label: 'Match 4',
      roundLabel: 'Upper R1',
      bracket: 'upper',
      round: 1,
      order: 4,
      redSource: { type: 'seed', seed: 3 },
      blueSource: { type: 'seed', seed: 6 },
      winnerTo: { matchId: 'M8', slot: 'blue' },
      loserTo: { matchId: 'M6', slot: 'blue' }
    },
    {
      id: 'M5',
      label: 'Match 5',
      roundLabel: 'Lower R1',
      bracket: 'lower',
      round: 2,
      order: 5,
      redSource: { type: 'loser', matchId: 'M1' },
      blueSource: { type: 'loser', matchId: 'M2' },
      winnerTo: { matchId: 'M9', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M6',
      label: 'Match 6',
      roundLabel: 'Lower R1',
      bracket: 'lower',
      round: 2,
      order: 6,
      redSource: { type: 'loser', matchId: 'M3' },
      blueSource: { type: 'loser', matchId: 'M4' },
      winnerTo: { matchId: 'M10', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M7',
      label: 'Match 7',
      roundLabel: 'Upper R2',
      bracket: 'upper',
      round: 2,
      order: 7,
      redSource: { type: 'winner', matchId: 'M1' },
      blueSource: { type: 'winner', matchId: 'M2' },
      winnerTo: { matchId: 'M11', slot: 'red' },
      loserTo: { matchId: 'M10', slot: 'red' }
    },
    {
      id: 'M8',
      label: 'Match 8',
      roundLabel: 'Upper R2',
      bracket: 'upper',
      round: 2,
      order: 8,
      redSource: { type: 'winner', matchId: 'M3' },
      blueSource: { type: 'winner', matchId: 'M4' },
      winnerTo: { matchId: 'M11', slot: 'blue' },
      loserTo: { matchId: 'M9', slot: 'red' }
    },
    {
      id: 'M9',
      label: 'Match 9',
      roundLabel: 'Lower R2',
      bracket: 'lower',
      round: 3,
      order: 9,
      redSource: { type: 'loser', matchId: 'M8' },
      blueSource: { type: 'winner', matchId: 'M5' },
      winnerTo: { matchId: 'M12', slot: 'red' },
      loserTo: null
    },
    {
      id: 'M10',
      label: 'Match 10',
      roundLabel: 'Lower R2',
      bracket: 'lower',
      round: 3,
      order: 10,
      redSource: { type: 'loser', matchId: 'M7' },
      blueSource: { type: 'winner', matchId: 'M6' },
      winnerTo: { matchId: 'M12', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M11',
      label: 'Match 11',
      roundLabel: 'Upper Final',
      bracket: 'upper',
      round: 4,
      order: 11,
      redSource: { type: 'winner', matchId: 'M7' },
      blueSource: { type: 'winner', matchId: 'M8' },
      winnerTo: { matchId: 'M14', slot: 'red' },
      loserTo: { matchId: 'M13', slot: 'red' }
    },
    {
      id: 'M12',
      label: 'Match 12',
      roundLabel: 'Lower R3',
      bracket: 'lower',
      round: 4,
      order: 12,
      redSource: { type: 'winner', matchId: 'M9' },
      blueSource: { type: 'winner', matchId: 'M10' },
      winnerTo: { matchId: 'M13', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M13',
      label: 'Match 13',
      roundLabel: 'Lower Final',
      bracket: 'lower',
      round: 5,
      order: 13,
      redSource: { type: 'loser', matchId: 'M11' },
      blueSource: { type: 'winner', matchId: 'M12' },
      winnerTo: { matchId: 'M14', slot: 'blue' },
      loserTo: null
    },
    {
      id: 'M14',
      label: 'Final 1',
      roundLabel: 'Grand Final 1',
      bracket: 'finals',
      round: 6,
      order: 14,
      redSource: { type: 'winner', matchId: 'M11' },
      blueSource: { type: 'winner', matchId: 'M13' },
      winnerTo: null,
      loserTo: null
    },
    {
      id: 'M15',
      label: 'Final Reset',
      roundLabel: 'Bracket Reset',
      bracket: 'finals',
      round: 7,
      order: 15,
      isReset: true,
      redSource: { type: 'winner', matchId: 'M11' },
      blueSource: { type: 'winner', matchId: 'M13' },
      winnerTo: null,
      loserTo: null
    }
  ]
}

export function getPlayoffBracketTemplate(size: BracketSize): PlayoffBracketNode[] {
  if (size === 4) return buildFourAllianceTemplate()
  if (size === 6) return buildSixAllianceTemplate()
  return buildEightAllianceTemplate()
}
