package multiplayer

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"

	"github.com/shivang991/DashDevil2D/apps/server/protocol"
)

var defaultBotTuning = readDefaultBotTuning()

type botTuning struct {
	ReactionMS         int     `json:"reactionMs"`
	Accuracy           float64 `json:"accuracy"`
	Aggression         float64 `json:"aggression"`
	MistakeProbability float64 `json:"mistakeProbability"`
}

type botTuningFile struct {
	valid botTuning
}

type botTuningRead struct {
	path  string
	value botTuning
	err   error
}

func parseBotTuning(data []byte) (botTuning, error) {
	// Every setting must be present. The sentinel values also reject JSON null.
	tuning := botTuning{ReactionMS: -1, Accuracy: -1, Aggression: -1, MistakeProbability: -1}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&tuning); err != nil {
		return botTuning{}, err
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return botTuning{}, errors.New("expected one tuning object")
	}
	if tuning.ReactionMS < 100 || tuning.ReactionMS > 1500 {
		return botTuning{}, errors.New("reactionMs must be an integer between 100 and 1500")
	}
	if tuning.Accuracy < 0 || tuning.Accuracy > 1 || tuning.Aggression < 0 || tuning.Aggression > 1 ||
		tuning.MistakeProbability < 0 || tuning.MistakeProbability > 1 {
		return botTuning{}, errors.New("accuracy, aggression and mistakeProbability must each be between 0 and 1")
	}
	return tuning, nil
}

func readDefaultBotTuning() botTuning {
	var defaults struct {
		Bots json.RawMessage `json:"bots"`
	}
	if err := json.Unmarshal([]byte(protocol.DefaultConfigurationJSON), &defaults); err != nil {
		panic(fmt.Sprintf("invalid configuration defaults: %s", err))
	}
	tuning, err := parseBotTuning(defaults.Bots)
	if err != nil {
		panic(fmt.Sprintf("invalid bot tuning defaults: %s", err))
	}
	return tuning
}

// Read before acquiring room ownership. Capture the validated result only when
// the next bot countdown is accepted, leaving active engine callbacks alone.
func readBotTuning(path string) botTuningRead {
	if path == "" {
		return botTuningRead{value: defaultBotTuning}
	}
	file, err := os.Open(path)
	if err != nil {
		return botTuningRead{path: path, err: err}
	}
	defer file.Close()
	const limit = 4096
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return botTuningRead{path: path, err: err}
	}
	if len(data) > limit {
		return botTuningRead{path: path, err: errors.New("bot tuning file exceeds 4 KiB")}
	}
	value, err := parseBotTuning(data)
	return botTuningRead{path: path, value: value, err: err}
}

func (file *botTuningFile) accept(read botTuningRead, logger *slog.Logger) {
	if read.err != nil {
		logger.Warn("bot_tuning_invalid", "path", read.path, "error", read.err)
		return
	}
	file.valid = read.value
}

func (file botTuningFile) current() botTuning {
	if file.valid.ReactionMS == 0 {
		return defaultBotTuning
	}
	return file.valid
}
