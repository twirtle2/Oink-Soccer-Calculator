import React, { useState } from 'react';
import { UserRound } from 'lucide-react';

const positionNames = { FW: 'Forward', MF: 'Midfielder', DF: 'Defender', GK: 'Goalkeeper' };
const positionOrder = ['FW', 'MF', 'DF', 'GK'];
const sources = { wallet: 'Wallet', 'team-url': 'Imported team', upload: 'Uploaded lineup', manual: 'Manual entry' };
const coreStats = [['ATT', 'Attack'], ['CTL', 'Control'], ['SPD', 'Speed'], ['DEF', 'Defence'], ['GKP', 'Goalkeeping']];
const specialistStats = [
  ['WRT', 'Work rate'], ['FIN', 'Finishing'], ['HDG', 'Heading'], ['TEC', 'Technique'], ['CMP', 'Composure'], ['TCK', 'Tackling'],
  ['dribbling', 'Dribbling'], ['passing', 'Passing'], ['crossing', 'Crossing'], ['pace', 'Pace'],
  ['strength', 'Strength'], ['interceptions', 'Interceptions'], ['positioning', 'Positioning'], ['marking', 'Marking'],
  ['shot_power', 'Shot power'], ['gk_reflexes', 'GK reflexes'], ['gk_handling', 'GK handling'], ['gk_one_on_one', 'GK one-on-one'],
];

const rating = (value) => value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value);
function RatingList({ stats, entries }) {
  return <dl className="oink-ratings">
    {entries.map(([key, label]) => {
      const value = rating(stats?.[key]);
      return <div key={key}><dt>{label}</dt><dd>{value === null ? '—' : value}</dd><span className="oink-stat-track" aria-hidden="true">{value !== null && <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />}</span></div>;
    })}
  </dl>;
}

export default function SquadPitch({ lineup, roster, structure, Avatar }) {
  const [selectedId, setSelectedId] = useState(null);
  const selected = roster.find((player) => player.id === selectedId) || lineup.find((player) => player.id === selectedId) || roster[0] || lineup[0];
  const allPlayers = [...roster, ...lineup.filter((player) => !roster.some((entry) => entry.id === player.id))];

  return <div className="oink-squad-grid">
    <section className="oink-squad-pitch-panel">
      <h2>Lineup preview</h2>
      <div className="oink-tactical-pitch">
        <div className="oink-pitch-markings" aria-hidden="true"><i /><b /><em /></div>
        {positionOrder.filter((position) => structure[position] > 0).map((position) => {
          const players = lineup.filter((player) => (player.selectedPosition || player.pos) === position);
          return <div key={position} className="oink-pitch-row">
            {Array.from({ length: structure[position] }, (_, index) => {
              const player = players[index];
              return player
                ? <button key={player.id} type="button" className="oink-pitch-player" aria-pressed={selected?.id === player.id} onClick={() => setSelectedId(player.id)}>
                  {React.createElement(Avatar, { player })}<span className="oink-player-position">{position}{player.outOfPosition ? ' !' : ''}</span>
                  <span className="oink-pitch-name">{player.name}</span>
                  {player.outOfPosition && <small>Out of position</small>}
                </button>
                : <div key={`${position}-${index}`} className="oink-empty-player" aria-label={`Empty ${positionNames[position]} slot`}>
                  <UserRound size={25} aria-hidden="true" /><span>{position}</span>
                </div>;
            })}
          </div>;
        })}
      </div>
      {!lineup.length && <p className="oink-empty-note">Connect a wallet or add players to preview your lineup.</p>}
    </section>
    <section className="oink-pool">
      <h2>Player pool</h2>
      {allPlayers.length ? <div className="oink-player-pool-list">
        {allPlayers.map((player) => <button key={player.id} className="oink-pool-player" type="button" aria-pressed={selected?.id === player.id} onClick={() => setSelectedId(player.id)}>
          {React.createElement(Avatar, { player })}<span><strong>{player.name}</strong><small>{sources[player.source] || 'Player'}{lineup.some((entry) => entry.id === player.id) && <span className="oink-pool-lineup">Lineup</span>}</small></span><span className="oink-rating">{rating(player.ovr) ?? '—'}</span>
        </button>)}
      </div> : <p className="oink-empty-note">No players loaded.</p>}
    </section>
    {selected && <section className="oink-player-inspector" aria-live="polite">
      <h2>Player details</h2>
      <div className="oink-player-summary">{React.createElement(Avatar, { player: selected })}<div><h3>{selected.name}</h3><p>{sources[selected.source] || 'Player'}</p>{selected.catalogSeason === 19 && selected.catalogGeneration && <p>Season 19 catalog</p>}</div></div>
      <RatingList stats={selected.stats} entries={coreStats.filter(([key]) => key !== 'GKP' || selected.pos === 'GK' || selected.positions?.includes('GK'))} />
      <h3>Specialist ratings</h3>
      <RatingList stats={selected.stats} entries={specialistStats.filter(([key]) => rating(selected.stats?.[key]) !== null)} />
      {!specialistStats.some(([key]) => rating(selected.stats?.[key]) !== null) && <p className="oink-empty-note">Specialist ratings unavailable.</p>}
    </section>}
  </div>;
}
