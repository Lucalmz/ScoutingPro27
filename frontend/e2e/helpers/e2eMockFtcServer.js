import http from 'node:http';

/**
 * Starts a local HTTP mock for the external FIRST FTC Events v2.0 API.
 * Pair with `process.env.FTC_API_BASE_URL` before launching Javalin backends
 * so backend `FtcApiClient` validates codes and serves matches offline.
 */
export async function startMockFtcApiServer({
  season = 2026,
  eventCode = 'USCALA',
  eventName = 'Mock FTC Qualifier',
  qualSchedule = [],
  playoffSchedule = [],
  rankings = [],
  teams = [],
  advancement = []
} = {}) {
  let state = {
    season,
    eventCode: String(eventCode).toUpperCase(),
    eventName,
    qualSchedule,
    playoffSchedule,
    rankings,
    teams,
    advancement
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const p = reqUrl.pathname;
    const sendJson = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };

    if (p.endsWith('/events')) {
      const requested = (reqUrl.searchParams.get('eventCode') || '').trim().toUpperCase();
      if (!requested || requested === state.eventCode) {
        return sendJson(200, {
          events: [
            {
              code: state.eventCode,
              name: state.eventName,
              dateStart: new Date(Date.now() - 86_400_000).toISOString(),
              dateEnd: new Date(Date.now() + 86_400_000).toISOString()
            }
          ]
        });
      }
      return sendJson(200, { events: [] });
    }

    if (p.includes('/schedule/') && p.endsWith('/qual/hybrid')) {
      return sendJson(200, { schedule: state.qualSchedule });
    }
    if (p.includes('/schedule/') && p.endsWith('/playoff/hybrid')) {
      return sendJson(200, { schedule: state.playoffSchedule });
    }
    if (p.includes('/matches/')) {
      const lvl = (reqUrl.searchParams.get('tournamentLevel') || '').toLowerCase();
      if (lvl === 'playoff') {
        return sendJson(200, { matches: state.playoffSchedule });
      }
      if (lvl === 'qual') {
        return sendJson(200, { matches: state.qualSchedule });
      }
      return sendJson(200, { matches: [...state.qualSchedule, ...state.playoffSchedule] });
    }
    if (p.includes('/scores/')) {
      return sendJson(200, { MatchScores: [] });
    }
    if (p.includes('/rankings/')) {
      return sendJson(200, { rankings: state.rankings });
    }
    if (p.includes('/awards/')) {
      return sendJson(200, { awards: [] });
    }
    if (p.includes('/alliances/')) {
      return sendJson(200, { alliances: [] });
    }
    if (p.includes('/advancement/')) {
      return sendJson(200, { advancement: state.advancement });
    }
    if (p.endsWith('/teams')) {
      return sendJson(200, { teams: state.teams, pageTotal: 1, pageCurrent: 1 });
    }

    return sendJson(404, { error: 'Not mocked: ' + p });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    update(patch) {
      state = { ...state, ...patch };
    },
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}
