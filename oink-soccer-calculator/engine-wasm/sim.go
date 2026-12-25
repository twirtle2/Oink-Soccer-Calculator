package main

import (
	"fmt"
	soccer "github.com/stein-f/oink-soccer-common/v2"
	"math/rand"
)

const engineVersion = "v2.1.1"
const engineCommit = "0d91774cf9ce6f1e5af83ce6cbe011af1828849c"

type request struct {
	Season            int               `json:"season"`
	Model             soccer.Model      `json:"model"`
	EngineVersion     string            `json:"engineVersion"`
	CatalogGeneration string            `json:"catalogGeneration"`
	Detailed          bool              `json:"detailed,omitempty"`
	Home              soccer.GameLineup `json:"home"`
	Away              soccer.GameLineup `json:"away"`
	MyHome            bool              `json:"myHome"`
	Trials            int               `json:"trials"`
	Seed              int64             `json:"seed"`
	Scenarios         []scenario        `json:"scenarios"`
}
type scenario struct {
	Key    string         `json:"key"`
	Boosts []soccer.Boost `json:"boosts"`
}
type result struct {
	FirstMatch   *soccer.MatchOutcome `json:"firstMatch,omitempty"`
	Key          string               `json:"key"`
	Wins         int                  `json:"wins"`
	Draws        int                  `json:"draws"`
	Losses       int                  `json:"losses"`
	GoalsFor     int                  `json:"goalsFor"`
	GoalsAgainst int                  `json:"goalsAgainst"`
	Trials       int                  `json:"trials"`
}

func validateLineup(lineup soccer.GameLineup) error {
	formation := map[soccer.FormationType]soccer.FormationConfig{
		soccer.FormationTypePyramid: soccer.ThePyramidFormation, soccer.FormationTypeDiamond: soccer.TheDiamondFormation, soccer.FormationTypeY: soccer.TheYFormation, soccer.FormationTypeBox: soccer.TheBoxFormation,
	}[lineup.Team.Formation]
	if formation.FormationType == "" {
		return fmt.Errorf("unknown formation")
	}
	seen := make(map[string]bool)
	for i, p := range lineup.Players {
		if p.SelectedPosition != formation.Slots[uint64(i+1)] {
			return fmt.Errorf("incorrect ordered lineup slot %d", i+1)
		}
		if p.ID == "" || seen[p.ID] {
			return fmt.Errorf("missing or duplicated player ID")
		}
		seen[p.ID] = true
		a := p.Attributes
		ratings := []int{a.OverallRating, a.GoalkeeperRating, a.DefenseRating, a.SpeedRating, a.ControlRating, a.AttackRating, a.AggressionRating, a.WorkRate, a.Finishing, a.Heading, a.Technique, a.Composure, a.Tackling, a.Dribbling, a.Passing, a.Crossing, a.Pace, a.Strength, a.Interceptions, a.Positioning, a.Marking, a.ShotPower, a.Reflexes, a.Handling, a.OneOnOne}
		for _, rating := range ratings {
			if rating < 1 || rating > 100 {
				return fmt.Errorf("incomplete or invalid season 19 attributes for %s", p.ID)
			}
		}
	}
	return nil
}

func runSim(r request) ([]result, error) {
	if r.Season != 19 || r.Model != soccer.ModelSteps || r.EngineVersion != engineVersion || r.CatalogGeneration == "" {
		return nil, fmt.Errorf("season 19 steps engine and assigned catalog required")
	}
	if len(r.Home.Players) != 5 || len(r.Away.Players) != 5 {
		return nil, fmt.Errorf("two complete five-player lineups are required")
	}
	if err := validateLineup(r.Home); err != nil {
		return nil, err
	}
	if err := validateLineup(r.Away); err != nil {
		return nil, err
	}
	if r.Trials < 1 || r.Trials > 20000 {
		return nil, fmt.Errorf("invalid simulation count")
	}
	if len(r.Scenarios) < 1 || len(r.Scenarios) > 10 {
		return nil, fmt.Errorf("invalid scenario count")
	}
	out := make([]result, 0, len(r.Scenarios))
	for _, sc := range r.Scenarios {
		home, away := r.Home, r.Away
		if r.MyHome {
			home.ItemBoosts = sc.Boosts
		} else {
			away.ItemBoosts = sc.Boosts
		}
		res := result{Key: sc.Key, Trials: r.Trials}
		for i := 0; i < r.Trials; i++ {
			outcome, err := soccer.RunGameWithModel(rand.New(rand.NewSource(r.Seed+int64(i))), home, away, soccer.ModelSteps)
			if err != nil {
				return nil, err
			}
			if r.Detailed && i == 0 {
				res.FirstMatch = &outcome
			}
			stats := soccer.CreateGameStats(outcome.Events)
			mine, other := stats.AwayTeamStats.Goals, stats.HomeTeamStats.Goals
			if r.MyHome {
				mine, other = other, mine
			}
			res.GoalsFor += mine
			res.GoalsAgainst += other
			if mine > other {
				res.Wins++
			} else if mine == other {
				res.Draws++
			} else {
				res.Losses++
			}
		}
		out = append(out, res)
	}
	return out, nil
}
