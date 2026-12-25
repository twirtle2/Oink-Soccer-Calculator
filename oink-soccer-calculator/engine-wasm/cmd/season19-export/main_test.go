package main

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	soccer "github.com/stein-f/oink-soccer-common/v2"
	"github.com/stein-f/oink-soccer-common/v2/algorand"
	"github.com/stein-f/oink-soccer-common/v2/allocation"
)

func TestRejectInvalidAssets(t *testing.T) {
	for _, raw := range []string{
		"name,player_id,tier\nA,Algorand:1,Tier S\nB,AlgorandAsset:1,Tier A\n",
		"name,player_id,tier\nA,Algorand:1,unknown\n",
		"name,player_id,tier\n",
	} {
		if _, err := parseAssets([]byte(raw)); err == nil {
			t.Fatalf("accepted malformed assets %q", raw)
		}
	}
}

func TestMatchOfficialRequiresExactOrderedAssignment(t *testing.T) {
	fake := []allocation.Assignment{
		{Asset: allocation.Asset{ID: "Algorand:42", Name: "Fixture A"}, Player: allocation.Candidate{ID: "L9001", Attributes: soccer.PlayerAttributes{BasedOnPlayer: "Fake Legend", GoalkeeperRating: 17}}},
		{Asset: allocation.Asset{ID: "Algorand:43", Name: "Fixture B"}, Player: allocation.Candidate{ID: "9002", Attributes: soccer.PlayerAttributes{BasedOnPlayer: "Fake B", GoalkeeperRating: 22}}},
	}
	header := "player_id,asset_name,fifa_player_id,player_name\n"
	a := "Algorand:42,Fixture A,L9001,Fake Legend\n"
	b := "Algorand:43,Fixture B,9002,Fake B\n"
	players, err := matchOfficial([]byte(header+a+b), fake)
	if err != nil || len(players) != 2 || players[0].AssetID != "42" || players[0].Attributes.GoalkeeperRating != 17 {
		t.Fatalf("bad exact match: %v, %v", players, err)
	}
	for _, raw := range []string{header + b + a, header + a, header + a + a, header + a + "Algorand:43,Fixture B,99,Fake B\n", header + a + "Algorand:43,Fixture B,9002,Wrong Name\n"} {
		if players, err := matchOfficial([]byte(raw), fake); err == nil || players != nil {
			t.Fatalf("accepted wrong official rows: %q", raw)
		}
	}
}

// Optional private integration check with the actual pinned FC27 dataset and
// fictional assets. Never run against a guessed live seed or publish its rows.
func TestPinnedFC27Replay(t *testing.T) {
	dataset := os.Getenv("OINK_TEST_FC27_DATASET")
	if dataset == "" {
		t.Skip("set OINK_TEST_FC27_DATASET to private official dataset")
	}
	raw, err := os.ReadFile(dataset)
	if err != nil || sha(raw) != pinnedDatasetSHA {
		t.Fatal("wrong source dataset")
	}
	rawAssets := []byte("name,player_id,tier\nFixture A,Algorand:42,Tier S\nFixture B,Algorand:43,Tier A\nFixture C,Algorand:44,Tier B\nFixture D,Algorand:45,Tier C\nFixture E,Algorand:46,Tier Specialist\nFixture F,Algorand:47,Tier Aggressive\n")
	assets, err := parseAssets(rawAssets)
	if err != nil {
		t.Fatal(err)
	}
	fictionalBlock := strings.Repeat("A", 52)
	a, err := replay(dataset, assets, algorand.SeedFromBlockHash(fictionalBlock))
	if err != nil {
		t.Fatal(err)
	}
	b, err := replay(dataset, assets, algorand.SeedFromBlockHash(fictionalBlock))
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(a, b) {
		t.Fatal("same seed replay differs")
	}
	var official bytes.Buffer
	writer := csv.NewWriter(&official)
	_ = writer.Write([]string{"player_id", "asset_name", "fifa_player_id", "player_name"})
	for _, item := range a {
		_ = writer.Write([]string{item.Asset.ID, item.Asset.Name, item.Player.ID, item.Player.Attributes.BasedOnPlayer})
	}
	writer.Flush()
	if err = writer.Error(); err != nil {
		t.Fatal(err)
	}
	players, err := matchOfficial(official.Bytes(), b)
	if err != nil {
		t.Fatal(err)
	}
	// Test-only, opt-in private handoff to the JavaScript stage test. These
	// are fictional inputs, never the production allocation.
	if dir := os.Getenv("OINK_TEST_FIXTURE_DIR"); dir != "" {
		exported, err := json.Marshal(export{Season: 19, Dataset: "fc27", DatasetSHA: pinnedDatasetSHA, SourceRepo: sourceRepo,
			SourceRef: strings.Repeat("f", 40), Round: 1, BlockHash: fictionalBlock, EligibleAssetsSHA: sha(rawAssets),
			AssignmentsSHA: sha(official.Bytes()), AssignmentCount: len(players), Players: players})
		if err != nil {
			t.Fatal(err)
		}
		for name, data := range map[string][]byte{"assets.csv": rawAssets, "assignments.csv": official.Bytes(), "export.json": exported} {
			file, err := os.OpenFile(filepath.Join(dir, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = file.Write(data); err != nil {
				t.Fatal(err)
			}
			if err = file.Close(); err != nil {
				t.Fatal(err)
			}
		}
	}

}
