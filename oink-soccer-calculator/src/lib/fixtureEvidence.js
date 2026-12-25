// A lineup and its reported injuries are one live model. Never infer current
// injury state from static assigned ratings or a separately cached wallet row.
const TACTIC_VALUES = { press: ['low', 'medium', 'high'], tempo: ['slow', 'normal', 'fast'], lineHeight: ['deep', 'normal', 'high'] };
const TACTIC_FIELDS = Object.keys(TACTIC_VALUES).concat('setPieceTaker');

export function projectPlayerAtKickoff(player, kickoff) {
  const expires = player.injuryDetails?.expires ? Date.parse(player.injuryDetails.expires) : NaN;
  // The official v2 ResolveInjuryExpiry returns 23:59:59 inclusive; retain
  // a reported injury if no valid expiry is available. Never assume recovery.
  if (player.injury && Number.isFinite(expires) && Number.isFinite(kickoff) && kickoff !== Number.MAX_SAFE_INTEGER && expires < kickoff) {
    return { ...player, injury: null, injuryDetails: null, injuryExpiresBeforeKickoff: true };
  }
  return player;
}

export function projectModelAtKickoff(model, kickoff) {
  if (!model) return model;
  return { ...model, players: (model.players || []).map(p => projectPlayerAtKickoff(p, kickoff)),
    availablePlayers: (model.availablePlayers || model.players || []).map(p => projectPlayerAtKickoff(p, kickoff)) };
}

export function readTacticEvidence(tactics, players) {
  const confirmed = {};
  const missing = [];
  const invalid = [];
  for (const key of TACTIC_FIELDS) {
    if (!Object.hasOwn(tactics || {}, key) || tactics[key] == null || (key !== 'setPieceTaker' && tactics[key] === '')) {
      missing.push(key);
      continue;
    }
    const value = tactics[key];
    if (key === 'setPieceTaker' ? typeof value !== 'string' || (value !== '' && !players.slice(1).some(p => String(p.id) === value)) : !TACTIC_VALUES[key].includes(value)) {
      invalid.push(key);
    } else confirmed[key] = value;
  }
  return { confirmed, missing, invalid, complete: missing.length === 0 && invalid.length === 0 };
}

export function hypotheticalTactics(evidence, players) {
  if (evidence.invalid.length > 0) return [];
  if (evidence.complete) return [{ key: 'confirmed', tactics: evidence.confirmed }];
  const outfield = players.slice(1);
  const specialist = (field) => outfield.slice().sort((a,b) => (b.stats?.[field] ?? 0) - (a.stats?.[field] ?? 0) || String(a.id).localeCompare(String(b.id)))[0]?.id;
  const profiles = [
    ['neutral assumption', { press: 'medium', tempo: 'normal', lineHeight: 'normal', setPieceTaker: '' }],
    ['aggressive assumption', { press: 'high', tempo: 'fast', lineHeight: 'high', setPieceTaker: specialist('TEC') || '' }],
    ['compact assumption', { press: 'low', tempo: 'slow', lineHeight: 'deep', setPieceTaker: specialist('CMP') || '' }],
  ];
  const seen = new Set();
  return profiles.flatMap(([key, profile]) => {
    const tactics = { ...profile, ...evidence.confirmed };
    const identity = JSON.stringify(tactics);
    if (seen.has(identity)) return [];
    seen.add(identity);
    return [{ key, tactics }];
  });
}
