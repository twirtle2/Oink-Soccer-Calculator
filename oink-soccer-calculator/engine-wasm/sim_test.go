package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	soccer "github.com/stein-f/oink-soccer-common/v2"
	"math/rand"
	"os"
	"reflect"
	"runtime"
	"strings"
	"testing"
)

func parityRequest(t *testing.T) request {
	t.Helper()
	b, err := os.ReadFile("testdata/steps-request.json")
	if err != nil {
		t.Fatal(err)
	}
	var req request
	if err = json.Unmarshal(b, &req); err != nil {
		t.Fatal(err)
	}
	return req
}
func TestOfficialStepsParity(t *testing.T) {
	req := parityRequest(t)
	actual, err := runSim(req)
	if err != nil {
		t.Fatal(err)
	}
	expected := []result{}
	for _, scenario := range req.Scenarios {
		home, away := req.Home, req.Away
		home.ItemBoosts = scenario.Boosts
		row := result{Key: scenario.Key, Trials: req.Trials}
		for i := 0; i < req.Trials; i++ {
			out, err := soccer.RunGameWithModel(rand.New(rand.NewSource(req.Seed+int64(i))), home, away, soccer.ModelSteps)
			if err != nil {
				t.Fatal(err)
			}
			if i == 0 {
				row.FirstMatch = &out
			}
			h, a := 0, 0
			for _, e := range out.Events {
				if e.IsGoal() {
					if e.GetGoalEvent().TeamType == soccer.TeamTypeHome {
						h++
					} else {
						a++
					}
				}
			}
			row.GoalsFor += h
			row.GoalsAgainst += a
			if h > a {
				row.Wins++
			} else if h == a {
				row.Draws++
			} else {
				row.Losses++
			}
		}
		expected = append(expected, row)
	}
	if !reflect.DeepEqual(actual, expected) {
		t.Fatal("native adapter differs from official ModelSteps")
	}
	if actual[0].FirstMatch.Totals == nil || len(actual[0].FirstMatch.Totals.HomePlayers) != 5 || len(actual[0].FirstMatch.Totals.AwayPlayers) != 5 {
		t.Fatal("missing match totals")
	}
	// Freeze the direct official output, not the adapter output, for actual WASM comparison.
	golden, err := json.MarshalIndent(expected, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if os.Getenv("UPDATE_STEPS_GOLDEN") == "1" {
		if err = os.WriteFile("testdata/steps-golden.json", append(golden, '\n'), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if runtime.GOARCH != "wasm" && os.Getenv("VERIFY_STEPS_WASM_PROFILE") != "1" && os.Getenv("UPDATE_STEPS_GOLDEN") != "1" {
		return
	}
	saved, err := os.ReadFile("testdata/steps-golden.json")
	if err != nil {
		t.Fatal(err)
	}
	if string(saved) != string(append(golden, '\n')) {
		t.Fatal("official native fixture drift")
	}
}
func TestRejectInvalidStepRequests(t *testing.T) {
	for _, change := range []func(*request){
		func(r *request) { r.Season = 18 },
		func(r *request) { r.Season = 20 },
		func(r *request) { r.Model = soccer.ModelClassic },
		func(r *request) { r.EngineVersion = "old" },
		func(r *request) { r.CatalogGeneration = "" },
		func(r *request) { r.Home.Players[1].Attributes.Passing = 0 },
		func(r *request) { r.Away.Players[0].Attributes.OverallRating = 0 },
		func(r *request) { r.Home.Players[0], r.Home.Players[1] = r.Home.Players[1], r.Home.Players[0] },
	} {
		req := parityRequest(t)
		change(&req)
		if _, err := runSim(req); err == nil {
			t.Fatal("invalid request accepted")
		}
	}
}

func TestTempoGridWasmReference(t *testing.T) {
	if runtime.GOARCH != "wasm" && os.Getenv("VERIFY_STEPS_WASM_PROFILE") != "1" && os.Getenv("UPDATE_STEPS_GOLDEN") != "1" {
		t.Skip("explicit wasm/no-FMA reference profile required")
	}
	req := parityRequest(t)
	var rows []string
	for _, homeTempo := range []soccer.TempoLevel{"slow", "normal", "fast"} {
		for _, awayTempo := range []soccer.TempoLevel{"slow", "normal", "fast"} {
			req.Home.Team.Tactics.Tempo = homeTempo
			req.Away.Team.Tactics.Tempo = awayTempo
			for i := 0; i < 100; i++ {
				seed := req.Seed + int64(i)
				out, err := soccer.RunGameWithModel(rand.New(rand.NewSource(seed)), req.Home, req.Away, soccer.ModelSteps)
				if err != nil {
					t.Fatal(err)
				}
				payload, err := json.Marshal(out)
				if err != nil {
					t.Fatal(err)
				}
				rows = append(rows, fmt.Sprintf("%x", sha256.Sum256(payload)))
			}
		}
	}
	actual := strings.Join(rows, "\n") + "\n"
	if os.Getenv("UPDATE_STEPS_GOLDEN") == "1" {
		if err := os.WriteFile("testdata/steps-tempo-grid.sha256", []byte(actual), 0644); err != nil {
			t.Fatal(err)
		}
	}
	expected, err := os.ReadFile("testdata/steps-tempo-grid.sha256")
	if err != nil {
		t.Fatal(err)
	}
	if string(expected) != actual {
		t.Fatal("official deterministic wasm/no-FMA tempo-grid reference drift")
	}
}
