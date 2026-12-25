import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSyntheticS19Fixture } from '../../testdata/syntheticSeason19.mjs';
import { fetchTeamLineup } from './lostPigsTeamImport.js';
import { hypotheticalTactics, projectModelAtKickoff, projectPlayerAtKickoff, readTacticEvidence } from './fixtureEvidence.js';
import { stepOpponentEvidence, stepRoster, stepSetupFromModel } from './stepReadiness.js';
import { engineLineup, makeStepRequest, stepSimulationFingerprint } from './engineSimulation.js';
const fixture = makeSyntheticS19Fixture();
const response = json => ({ ok: true, status: 200, json: async () => json });
const kickoff = Date.parse('2027-01-01T00:00:00Z');
const injury = expires => ({ injury: { severity: 'High', stats_reduction: .85, name: 'Synthetic injury' }, expires });

test('reported injuries expire at kickoff only when expiry is known and strictly earlier', () => {
  const p = { injury:'High', injuryDetails:{ statsReduction:.85, expires:'2026-12-31T23:59:59Z' } };
  const expired = projectPlayerAtKickoff(p, kickoff);
  assert.equal(expired.injury, null);
  assert.equal(expired.injuryExpiresBeforeKickoff, true);
  const equality = { ...p, injuryDetails:{ ...p.injuryDetails, expires:'2027-01-01T00:00:00Z' } };
  assert.equal(projectPlayerAtKickoff(equality,kickoff), equality);
  const unknown = { ...p, injuryDetails:{ ...p.injuryDetails, expires:null } };
  assert.equal(projectPlayerAtKickoff(unknown,kickoff), unknown);
  assert.equal(projectPlayerAtKickoff(p, Number.MAX_SAFE_INTEGER), p);
  assert.equal(p.injury,'High');
});

test('authoritative model carries selected and bench injury snapshot atomically vs stale wallet, kickoff fingerprints differ', async () => {
  const previousFetch = global.fetch;
  const home = structuredClone(fixture.teams[fixture.myTeamId]);
  let current = structuredClone(home);
  try {
    global.fetch = async url => response(decodeURIComponent(String(url)).endsWith(fixture.myTeamId) ? current : fixture.teams[fixture.opponentTeamId]);
    const older = await fetchTeamLineup(fixture.myTeamId, { season:19, catalog:fixture.catalog });
    current.team_selection.slots[2].asset.injury = injury('2027-01-02T00:00:00Z');
    current.team_selection.not_selected[0].asset.injury = injury('2026-12-31T23:59:59Z');
    const fresh = await fetchTeamLineup(fixture.myTeamId,{season:19,catalog:fixture.catalog});
    const opponent = await fetchTeamLineup(fixture.opponentTeamId,{season:19,catalog:fixture.catalog});
    const projected = projectModelAtKickoff(fresh,kickoff);
    assert.equal(projected.players[1].injury,'High');
    assert.equal(projected.availablePlayers[1].injury,'High');
    assert.equal(projected.availablePlayers[5].injury,null);
    assert.equal(projected.availablePlayers[5].injuryExpiresBeforeKickoff,true);
    assert.equal(fresh.availablePlayers[5].injury,'High');
    const staleWallet = [{...older.availablePlayers[1], source:'wallet'}];
    const roster = stepRoster(fixture.catalog, projected.availablePlayers, staleWallet);
    assert.equal(roster.find(p=>p.assetId===fresh.players[1].assetId).injury,'High');
    const before = stepSetupFromModel(older,fixture.catalog,kickoff);
    const after = stepSetupFromModel(fresh,fixture.catalog,kickoff);
    const later = stepSetupFromModel(fresh,fixture.catalog,Date.parse('2027-01-03T00:00:00Z'));
    const opp = stepSetupFromModel(opponent,fixture.catalog,kickoff);
    const req = own => makeStepRequest({ home:engineLineup(own.lineup,own.formation,own.tactics,[]), away:engineLineup(opp.lineup,opp.formation,opp.tactics,[]), myHome:true, trials:10, seed:1 });
    const injured = req(after);
    assert.equal(injured.home.players[1].injury.injury.stats_reduction,.85);
    assert.notEqual(stepSimulationFingerprint(req(before)),stepSimulationFingerprint(injured));
    assert.equal(req(later).home.players[1].injury,undefined);
    assert.notEqual(stepSimulationFingerprint(injured),stepSimulationFingerprint(req(later)));
  } finally { global.fetch=previousFetch; }
});

test('missing opponent controls are not neutral facts; known fields stay fixed across distinct bounded hypotheses', async () => {
  const previousFetch=global.fetch;
  const partial=structuredClone(fixture.teams[fixture.opponentTeamId]);
  partial.team.tactics={ Press:'high', SetPieceTaker:'' };
  try {
    global.fetch=async()=>response(partial);
    let model=await fetchTeamLineup(fixture.opponentTeamId,{season:19,catalog:fixture.catalog});
    assert.deepEqual(model.tactics,{press:'high',setPieceTaker:''});
    assert.equal(stepSetupFromModel(model,fixture.catalog,kickoff),null);
    const evidence=stepOpponentEvidence(model,fixture.catalog,kickoff);
    assert.deepEqual(evidence.missing,['tempo','lineHeight']);
    assert.equal(evidence.complete,false);
    assert.equal(evidence.variants.length,3);
    assert.ok(evidence.variants.every(v=>v.setup.tactics.press==='high' && v.setup.tactics.setPieceTaker===''));
    assert.equal(new Set(evidence.variants.map(v=>JSON.stringify(v.setup.tactics))).size,3);
    delete partial.team.tactics;
    model=await fetchTeamLineup(fixture.opponentTeamId,{season:19,catalog:fixture.catalog});
    assert.equal(model.tactics,null);
    assert.ok(stepOpponentEvidence(model,fixture.catalog,kickoff).variants.length<=3);
    partial.team.tactics={Press:'unsupported',Tempo:'normal',LineHeight:'normal',SetPieceTaker:''};
    model=await fetchTeamLineup(fixture.opponentTeamId,{season:19,catalog:fixture.catalog});
    assert.equal(stepOpponentEvidence(model,fixture.catalog,kickoff),null);
    partial.team.tactics={Press:'medium',Tempo:'normal',LineHeight:'normal',SetPieceTaker:''};
    model=await fetchTeamLineup(fixture.opponentTeamId,{season:19,catalog:fixture.catalog});
    assert.equal(stepOpponentEvidence(model,fixture.catalog,kickoff).complete,true);
    assert.equal(stepOpponentEvidence(model,fixture.catalog,kickoff).variants.length,1);
  } finally {global.fetch=previousFetch;}
});

test('unknown set-piece taker hypotheses respect confirmed tactics and selected outfield identity', () => {
  const players = [{id:'gk',stats:{TEC:100,CMP:100}}, {id:'def',stats:{TEC:99,CMP:60}}, {id:'mid',stats:{TEC:40,CMP:98}},{id:'fw',stats:{TEC:60,CMP:60}}];
  const evidence = readTacticEvidence({press:'low',tempo:'slow',lineHeight:'deep'},players);
  assert.deepEqual(evidence.missing,['setPieceTaker']);
  const variants = hypotheticalTactics(evidence,players);
  assert.deepEqual(new Set(variants.map(x=>x.tactics.setPieceTaker)),new Set(['','def','mid']));
  assert.ok(variants.every(x=>x.tactics.press==='low' && x.tactics.tempo==='slow' && x.tactics.lineHeight==='deep'));
});
