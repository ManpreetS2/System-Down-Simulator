/**
 * Smoke tests for Markdown postmortem export.
 * Run via: npm run test:engine (chained after engine-smoke).
 */
import { INCIDENTS } from '../src/data/incidents';
import { initialState, reducer } from '../src/game/engine';
import {
  buildPostmortemMarkdown,
  computeStats,
  gradeFor,
  isShiftFinished,
  postmortemFilename,
  postmortemStatusTag,
  rankFor,
} from '../src/game/report';
import type { DecisionRecord, GameState } from '../src/types';
import { formatScore, sanitizeMarkdownFragment } from '../src/utils/markdown';

let failures = 0;
function assert(cond: boolean, label: string): void {
  if (cond) {
    console.log(`  ok: ${label}`);
  } else {
    failures += 1;
    console.error(`  FAIL: ${label}`);
  }
}

function blankEffects() {
  return { health: 0, trust: 0, revenue: 0, budget: 0 };
}

function makeRecord(overrides: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    incidentId: 'failed-deploy',
    incidentTitle: 'Failed Deploy',
    severity: 'SEV2',
    category: 'deploy',
    actionLabel: 'Rollback',
    risk: 'low',
    focus: 'safety',
    quality: 'success',
    timedOut: false,
    score: 80,
    responseSec: 12,
    atShiftSec: 45,
    totalRevenueDelta: 1000,
    effects: blankEffects(),
    explanation: 'Rollback restored service.',
    responseMode: 'choice',
    investigationsUsed: 0,
    ...overrides,
  };
}

function baseOverState(overrides: Partial<GameState> = {}): GameState {
  const base = initialState('junior');
  return {
    ...base,
    phase: 'over',
    difficulty: 'junior',
    queue: ['failed-deploy', 'memory-leak', 'db-overload'],
    index: 2,
    score: 200,
    bestStreak: 2,
    shiftElapsedSec: 180,
    records: [],
    gameOverReason: null,
    metrics: {
      ...base.metrics,
      health: 72,
      trust: 68,
      budget: 50_000,
      revenueSaved: 12_000,
      revenueLost: 4_000,
      spend: 8_000,
    },
    ...overrides,
  };
}

console.log('Report: completed shift markdown');
{
  const state = baseOverState({
    records: [
      makeRecord({ score: 90, quality: 'success', atShiftSec: 40 }),
      makeRecord({
        incidentId: 'memory-leak',
        incidentTitle: 'Memory Leak',
        score: 40,
        quality: 'partial',
        risk: 'medium',
        atShiftSec: 100,
        actionLabel: 'Restart pod',
        explanation: 'Bought time but leak remains.',
      }),
      makeRecord({
        incidentId: 'db-overload',
        incidentTitle: 'DB Overload',
        score: 70,
        quality: 'success',
        atShiftSec: 160,
      }),
    ],
    score: 200,
  });
  const md = buildPostmortemMarkdown(state);
  assert(md.startsWith('# Incident Postmortem'), 'report has Markdown title');
  assert(md.includes('**Status:** Shift complete'), 'completed shift status');
  assert(md.includes('**Difficulty:** Junior'), 'difficulty label present');
  assert(isShiftFinished(state), 'isShiftFinished true when no game-over reason');
  assert(postmortemStatusTag(state) === 'complete', 'status tag is complete');
  const grade = gradeFor(state.score, state.queue.length, true);
  const rank = rankFor(state.score, state.records.length);
  assert(md.includes(`- **Grade:** ${grade}`), `grade matches helper (${grade})`);
  assert(md.includes(`- **Rank:** ${rank}`), `rank matches helper (${rank})`);
  assert(md.includes(`**Final score:** ${formatScore(200)}`), 'final score present (locale-stable)');
  assert(md.includes('## Key metrics'), 'key metrics section');
  assert(md.includes('## Incident timeline'), 'timeline section');
  assert(md.includes('Failed Deploy'), 'timeline includes first incident');
  assert(md.includes('Memory Leak'), 'timeline includes second incident');
  assert(md.includes('## Recommendations'), 'recommendations section');
  assert(md.includes('## Notable decisions'), 'notable decisions when records exist');
  assert(md.includes('## Final company state'), 'final company state section');
  assert(!md.includes('## Early termination'), 'no early-termination section when finished');
  const name = postmortemFilename(state, new Date('2026-10-17T12:00:00Z'));
  assert(name === 'incident-postmortem-2026-10-17-junior-complete.md', 'filename exact for completed shift');
}

console.log('Report: early failure markdown');
{
  const reason =
    'System health hit zero. The platform went completely dark and leadership called the shift.';
  const state = baseOverState({
    gameOverReason: reason,
    records: [
      makeRecord({
        quality: 'failure',
        score: -40,
        risk: 'high',
        actionLabel: 'Delete the database',
        explanation: 'Catastrophic.',
      }),
      makeRecord({
        incidentId: 'memory-leak',
        incidentTitle: 'Memory Leak',
        quality: 'failure',
        score: -30,
        risk: 'high',
        timedOut: false,
      }),
    ],
    score: -70,
    metrics: {
      ...baseOverState().metrics,
      health: 0,
      trust: 40,
      budget: 10_000,
      spend: 40_000,
    },
    minHealth: 0,
  });
  const md = buildPostmortemMarkdown(state);
  assert(!isShiftFinished(state), 'isShiftFinished false on early end');
  assert(postmortemStatusTag(state) === 'ended-early', 'status tag is ended-early');
  assert(md.includes('**Status:** Shift ended early'), 'early-failure status');
  assert(md.includes('## Early termination'), 'early termination heading');
  assert(md.includes(reason), 'includes exact game-over reason');
  assert(
    postmortemFilename(state, new Date('2026-10-17T12:00:00Z')) ===
      'incident-postmortem-2026-10-17-junior-ended-early.md',
    'filename exact for early end',
  );
  assert(md.includes('Outcome: Backfired · -40 pts'), 'failure outcome uses Backfired label and -40 pts');
  assert(md.includes('Outcome: Backfired · -30 pts'), 'second failure outcome present');
}

console.log('Report: timed-out incidents markdown');
{
  const state = baseOverState({
    records: [
      makeRecord({
        timedOut: true,
        quality: 'failure',
        score: -50,
        actionLabel: null,
        risk: null,
        focus: null,
        responseMode: 'timeout',
        responseSec: 90,
        explanation: 'Timer expired with no action.',
      }),
      makeRecord({
        incidentId: 'memory-leak',
        incidentTitle: 'Memory Leak',
        timedOut: true,
        quality: 'failure',
        score: -45,
        actionLabel: null,
        responseMode: 'timeout',
        explanation: 'No response.',
      }),
    ],
    score: -95,
  });
  const stats = computeStats(state.records);
  assert(stats.timeouts === 2, 'stats count timeouts');
  const md = buildPostmortemMarkdown(state);
  assert(md.includes('Outcome: Timed out · -50 pts'), 'first timeout outcome exact');
  assert(md.includes('Outcome: Timed out · -45 pts'), 'second timeout outcome exact');
  assert(md.includes('No response before the countdown expired.'), 'timeout action wording');
  assert(md.includes('| Timed out | 2 |'), 'metrics table shows timeout count');
  assert(
    md.includes('You let 2 incidents time out with no response.'),
    'recommendations include exact timeout guidance',
  );
}

console.log('Report: empty incident history');
{
  const state = baseOverState({
    records: [],
    score: 0,
    queue: ['failed-deploy'],
    gameOverReason: 'Customer trust hit zero. Churn spiked past the point of recovery and the shift was called.',
    metrics: {
      ...baseOverState().metrics,
      health: 50,
      trust: 0,
      budget: 20_000,
    },
  });
  const md = buildPostmortemMarkdown(state);
  assert(md.includes('_The shift ended before any incident was handled._'), 'empty timeline message');
  assert(!md.includes('## Notable decisions'), 'no notable decisions without records');
  assert(md.includes('| Incidents resolved | 0/1 |'), 'zero resolved in metrics');
  assert(md.includes('| Avg response time | — |'), 'dash for empty avg response');
  assert(md.includes('## Recommendations'), 'still emits recommendations');
  assert(computeStats([]).accuracyPct === 0, 'empty stats accuracy is 0');
}

console.log('Report: open-response markdown sanitization');
{
  const dirty =
    '# Injected heading\n| broken | table |\n<img src=x onerror=alert(1)>\n[link](javascript:alert(1))\n`code` and **stars**';
  const cleaned = sanitizeMarkdownFragment(dirty);
  assert(!cleaned.includes('\n'), 'sanitize flattens newlines to a single line');
  assert(cleaned.startsWith('\\#'), 'sanitize escapes leading hash');
  assert(cleaned.includes('\\|'), 'sanitize escapes table pipes');
  assert(cleaned.includes('&lt;img'), 'sanitize neutralizes raw HTML open tags');
  assert(cleaned.includes('&gt;'), 'sanitize neutralizes raw HTML close brackets');
  assert(cleaned.includes('\\[link\\]'), 'sanitize escapes link brackets');
  assert(cleaned.includes('\\`code\\`'), 'sanitize escapes backticks');
  assert(!cleaned.includes('<img'), 'raw img tag does not survive sanitization');

  const state = baseOverState({
    records: [
      makeRecord({
        responseMode: 'open',
        actionLabel: `Open response: ${dirty}`,
        explanation: `Line1\n## oops\nmore | pipes and <b>html</b> plus [x](\`y\`)`,
        score: 55,
      }),
    ],
    score: 55,
  });
  const md = buildPostmortemMarkdown(state);
  const headingCount = (md.match(/^## /gm) ?? []).length;
  assert(headingCount === 5, `expected 5 ## headings in completed report, got ${headingCount}`);
  assert((md.match(/^\| Metric \| Value \|$/m) ?? []).length === 1, 'metrics table header intact once');
  assert((md.match(/^\| --- \| --- \|$/m) ?? []).length === 1, 'metrics table separator intact once');
  assert(!md.includes('\n## oops\n'), 'explanation newlines do not inject headings');
  assert(md.includes('Action: Open response:'), 'open response action prefix preserved');
  assert(md.includes('\\|'), 'pipes escaped in open-response content');
  assert(md.includes('&lt;'), 'HTML angle brackets neutralized in report');
  assert(md.includes('\\[') && md.includes('\\]'), 'link brackets escaped in report');
  assert(md.includes('\\`'), 'backticks escaped in report');
  assert(!/^# Injected heading$/m.test(md), 'leading hash does not create a top-level heading from user text');

  // Static content must stay readable (no odd escapes on authored recommendations).
  const cleanState = baseOverState({
    records: [makeRecord({ score: 90, quality: 'success' })],
    score: 90,
  });
  const cleanMd = buildPostmortemMarkdown(cleanState);
  assert(cleanMd.includes('Failed Deploy'), 'static incident title unchanged');
  assert(!cleanMd.includes('&lt;'), 'clean report has no HTML entity noise');
  assert(!cleanMd.includes('\\`'), 'clean report has no backtick escapes');
}

console.log('Report: locale-stable score formatting');
{
  assert(formatScore(1234) === '1,234', 'formatScore uses ASCII grouping');
  assert(formatScore(-50) === '-50', 'formatScore handles negatives');
  assert(formatScore(650) === '650', 'formatScore leaves small ints ungrouped');
}

console.log('Report: engine-produced completed junior shift');
{
  const allIds = INCIDENTS.map((i) => i.id);
  let now = 9_000_000;
  let s: GameState = reducer(initialState('junior'), {
    type: 'START',
    difficulty: 'junior',
    queue: allIds.slice(0, 3),
    now,
  });
  let guard = 0;
  while (s.phase !== 'over' && guard < 30) {
    guard += 1;
    if (s.phase === 'incident') {
      now += 2000;
      s = reducer(s, { type: 'TICK', now });
      const incident = INCIDENTS.find((i) => i.id === s.queue[s.index])!;
      const safest = incident.actions.find((a) => a.risk === 'low') ?? incident.actions[0];
      s = reducer(s, { type: 'CHOOSE', actionId: safest.id, roll: 0.01, now });
    } else if (s.phase === 'result') {
      now += 1000;
      s = reducer(s, { type: 'CONTINUE', now });
    }
  }
  assert(s.phase === 'over', 'short junior shift reaches over');
  const md = buildPostmortemMarkdown(s);
  assert(md.includes('# Incident Postmortem'), 'engine shift yields a report');
  assert(s.records.every((r) => md.includes(r.incidentTitle)), 'every record title appears');
  assert(md.includes(`**Final score:** ${formatScore(s.score)}`), 'score matches engine state');
}

console.log('Report: notable calls and recommendations match the shift');
{
  const timeout = { timedOut: true, quality: 'failure', actionLabel: null } as const;
  const allTimedOut = [makeRecord({ ...timeout, score: -80 }), makeRecord({ ...timeout, score: -65 })];
  assert(computeStats(allTimedOut).strongest === null, 'a timeout is never the strongest call');
  const allGood = [makeRecord({ score: 110 }), makeRecord({ score: 45 })];
  assert(computeStats(allGood).mostDamaging === null, 'a success is never the most damaging call');

  const idle = buildPostmortemMarkdown(baseOverState({ records: allTimedOut, score: -145 }));
  assert(!idle.includes('Strong shift overall'), 'a failed shift is not called strong');
  assert(!idle.includes('Try a harder difficulty'), 'a failed shift is not told to go harder');
  assert(!idle.includes('Several decisions backfired'), 'timeouts are not counted as bad decisions');

  assert(!idle.includes('streak discipline'), 'an all-timeout shift gets no streak advice');
  const collapsed = buildPostmortemMarkdown(
    baseOverState({ records: [makeRecord({ score: 90 })], score: 90, gameOverReason: 'x' }),
  );
  assert(!collapsed.includes('streak discipline'), 'a failed shift gets no streak advice');
  const negative = [makeRecord({ quality: 'failure', score: -45 })];
  assert(computeStats(negative).strongest === null, 'a negative call is never the strongest');
  const zero = [makeRecord({ quality: 'partial', score: 0 })];
  assert(computeStats(zero).strongest === null, 'a zero-point call is never the strongest');

  const great = [makeRecord({ score: 110 }), makeRecord({ score: 120 })];
  const senior = buildPostmortemMarkdown(
    baseOverState({ difficulty: 'senior', records: great, score: 230 }),
  );
  assert(senior.includes('Strong shift overall'), 'a clean shift is still called strong');
  assert(!senior.includes('Try a harder difficulty'), 'Senior has no harder difficulty');
}

console.log(failures === 0 ? '\nALL REPORT CHECKS PASSED' : `\n${failures} REPORT CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
