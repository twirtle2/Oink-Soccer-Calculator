// Command season19-export reconstructs exact assigned attributes using the
// pinned official allocation library. Nothing is exported unless every
// replayed assignment matches the official committed CSV.
package main

import (
	"context"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	soccer "github.com/stein-f/oink-soccer-common/v2"
	"github.com/stein-f/oink-soccer-common/v2/algorand"
	"github.com/stein-f/oink-soccer-common/v2/allocation"
	"github.com/stein-f/oink-soccer-common/v2/allocation/fifacsv"
)

const pinnedDatasetSHA = "e73723faf44936c6d77142b42e9b9be8891b91f5c7d957a3319e9d16ad52e93f"
const sourceRepo = "https://github.com/stein-f/oink-soccer-common"

var assetPattern = regexp.MustCompile("^(?:Algorand:|AlgorandAsset:)?([0-9]+)$")
var hashPattern = regexp.MustCompile("^[A-Z2-7]{52}$")
var refPattern = regexp.MustCompile("^[0-9a-f]{40}$")

type player struct {
	AssetID      string                  `json:"assetId"`
	FifaPlayerID string                  `json:"fifaPlayerId"`
	Attributes   soccer.PlayerAttributes `json:"attributes"`
}

type export struct {
	Season            int      `json:"season"`
	Dataset           string   `json:"dataset"`
	DatasetSHA        string   `json:"datasetSha256"`
	SourceRepo        string   `json:"sourceRepo"`
	SourceRef         string   `json:"sourceRef"`
	Round             uint64   `json:"round"`
	BlockHash         string   `json:"blockHash"`
	EligibleAssetsSHA string   `json:"eligibleAssetsSha256"`
	AssignmentsSHA    string   `json:"assignmentsSha256"`
	AssignmentCount   int      `json:"assignmentCount"`
	Players           []player `json:"players"`
}

func sha(raw []byte) string {
	hash := sha256.Sum256(raw)
	return hex.EncodeToString(hash[:])
}

func readRows(raw []byte, headers []string) ([][]string, error) {
	reader := csv.NewReader(strings.NewReader(string(raw)))
	reader.FieldsPerRecord = len(headers)
	rows, err := reader.ReadAll()
	if err != nil {
		return nil, err
	}
	if len(rows) < 2 {
		return nil, fmt.Errorf("CSV contains no data")
	}
	for i, header := range rows[0] {
		if header != headers[i] {
			return nil, fmt.Errorf("unexpected CSV header %q at %d", header, i)
		}
	}
	return rows[1:], nil
}

func parseAssets(raw []byte) ([]allocation.Asset, error) {
	rows, err := readRows(raw, []string{"name", "player_id", "tier"})
	if err != nil {
		return nil, err
	}
	assets := make([]allocation.Asset, 0, len(rows))
	seen := map[string]bool{}
	for _, row := range rows {
		id := assetPattern.FindStringSubmatch(row[1])
		if id == nil || seen[id[1]] || strings.TrimSpace(row[0]) == "" {
			return nil, fmt.Errorf("duplicate or malformed eligible asset")
		}
		seen[id[1]] = true
		tier := allocation.AssetTier(row[2])
		switch tier {
		case allocation.AssetTierS, allocation.AssetTierA, allocation.AssetTierB, allocation.AssetTierC, allocation.AssetTierSpecialist, allocation.AssetTierAggressive:
		default:
			return nil, fmt.Errorf("unknown eligible tier %q", tier)
		}
		assets = append(assets, allocation.Asset{Name: row[0], ID: row[1], Tier: tier})
	}
	return assets, nil
}

func matchOfficial(official []byte, assigned []allocation.Assignment) ([]player, error) {
	rows, err := readRows(official, []string{"player_id", "asset_name", "fifa_player_id", "player_name"})
	if err != nil {
		return nil, err
	}
	if len(rows) != len(assigned) {
		return nil, fmt.Errorf("official assignment count %d != replay count %d", len(rows), len(assigned))
	}
	players := make([]player, 0, len(rows))
	for i, a := range assigned {
		row := rows[i]
		if row[0] != a.Asset.ID || row[1] != a.Asset.Name || row[2] != a.Player.ID || row[3] != a.Player.Attributes.BasedOnPlayer {
			return nil, fmt.Errorf("official assignment differs from block replay at row %d", i+2)
		}
		id := assetPattern.FindStringSubmatch(a.Asset.ID)
		if id == nil {
			return nil, fmt.Errorf("invalid replay asset")
		}
		players = append(players, player{AssetID: id[1], FifaPlayerID: a.Player.ID, Attributes: a.Player.Attributes})
	}
	return players, nil
}

// Same random stream and iteration order as upstream v2/cmd/allocation/main.go:
// candidate missing-rating draws consume the seed before the actual draw.
func replay(dataset string, assets []allocation.Asset, source *rand.Rand) ([]allocation.Assignment, error) {
	candidates, err := fifacsv.LoadCandidates(dataset, source)
	if err != nil {
		return nil, err
	}
	if len(candidates) != 17890 {
		return nil, fmt.Errorf("expected 17890 FC27 candidates, got %d", len(candidates))
	}
	return allocation.Allocate(source, allocation.NewPool(candidates, allocation.DefaultRules()), assets)
}

func run(w io.Writer, datasetPath, assetsPath, officialPath, ref string, round uint64) error {
	if !refPattern.MatchString(ref) || round == 0 {
		return fmt.Errorf("invalid allocation source reference or round")
	}
	dataset, err := os.ReadFile(datasetPath)
	if err != nil {
		return err
	}
	if sha(dataset) != pinnedDatasetSHA {
		return fmt.Errorf("FC27 source changed from pinned data")
	}
	rawAssets, err := os.ReadFile(assetsPath)
	if err != nil {
		return err
	}
	assets, err := parseAssets(rawAssets)
	if err != nil {
		return err
	}
	official, err := os.ReadFile(officialPath)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	client := algorand.NewClient(&http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }})
	bs, err := client.FetchBlockSeed(ctx, round)
	if err != nil {
		return err
	}
	if bs.Round != round || !hashPattern.MatchString(bs.BlockHash) {
		return fmt.Errorf("invalid block seed proof")
	}
	assigned, err := replay(datasetPath, assets, bs.Source)
	if err != nil {
		return err
	}
	players, err := matchOfficial(official, assigned)
	if err != nil {
		return err
	}
	return json.NewEncoder(w).Encode(export{
		Season: 19, Dataset: "fc27", DatasetSHA: pinnedDatasetSHA, SourceRepo: sourceRepo, SourceRef: ref,
		Round: round, BlockHash: bs.BlockHash, EligibleAssetsSHA: sha(rawAssets), AssignmentsSHA: sha(official),
		AssignmentCount: len(players), Players: players,
	})
}

func main() {
	dataset := flag.String("dataset", "", "pinned FC27 CSV")
	assets := flag.String("assets", "", "official season 19 eligible assets CSV")
	assignments := flag.String("assignments", "", "official committed season 19 assignments CSV")
	ref := flag.String("source-ref", "", "official allocation commit")
	round := flag.Uint64("round", 0, "official allocation block round")
	flag.Parse()
	if err := run(os.Stdout, *dataset, *assets, *assignments, *ref, *round); err != nil {
		log.Fatal(err)
	}
}
