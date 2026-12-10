package multiplayer

import (
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/shivang991/DashDevil2D/apps/server/configuration"
	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
	"github.com/shivang991/DashDevil2D/apps/server/simulation"
)

func TestBotRoundsCaptureLastValidTuning(t *testing.T) {
	file := filepath.Join(t.TempDir(), "bot.json")
	var tuning botTuningFile
	startRound := func(mode string) *simulation.Engine {
		t.Helper()
		tuning.accept(readBotTuning(file), slog.Default())
		settings, err := configuration.Capture([]byte(p.DefaultConfigurationJSON), mode, nil)
		if err != nil {
			t.Fatal(err)
		}
		ids := [2]p.Identity{{RoomId: 1, SeatSession: 1, PairGeneration: 1, Seat: 0}, {RoomId: 1, SeatSession: 2, PairGeneration: 1, Seat: 1}}
		engine, err := simulation.New(settings, 1, ids, 1)
		if err != nil {
			t.Fatal(err)
		}
		driver := newBotDriver(p.SeatIndexPlayer2, settings.Context(1), tuning, 1)
		engine.SetInputSource(p.SeatIndexPlayer2, driver.input)
		engine.Disconnect(ids[0])
		return engine
	}
	write := func(json string) {
		t.Helper()
		if err := os.WriteFile(file, []byte(json), 0600); err != nil {
			t.Fatal(err)
		}
	}
	firstAccepted := func(engine *simulation.Engine) uint64 {
		t.Helper()
		for _, seconds := range []float64{.4, .8, 1.2, 1.6} {
			events, err := engine.AdvanceTo(seconds)
			if err != nil {
				t.Fatal(err)
			}
			for _, event := range events {
				if event.Type == "input" && *event.Seat == p.SeatIndexPlayer2 && event.Disposition == "accepted" {
					return event.TimeUs
				}
			}
		}
		t.Fatal("bot never drove with the human disconnected")
		return 0
	}

	write(`{"reactionMs":500,"accuracy":1,"aggression":1,"mistakeProbability":0}`)
	active := startRound("drag-race")
	write(`{"reactionMs":150,"accuracy":1,"aggression":1,"mistakeProbability":0}`)
	next := startRound("road-rage")
	write(`{"reactionMs":0,"accuracy":1,"aggression":1,"mistakeProbability":0}`)
	fallback := startRound("drag-race")

	if elapsed := firstAccepted(active); elapsed < 500000 || elapsed > 600000 {
		t.Fatalf("active round's bot input at %dµs, want 500–600ms", elapsed)
	}
	if elapsed := firstAccepted(next); elapsed < 150000 || elapsed > 200000 {
		t.Fatalf("next round's bot input at %dµs, want 150–200ms", elapsed)
	}
	if elapsed := firstAccepted(fallback); elapsed < 150000 || elapsed > 200000 {
		t.Fatalf("invalid edit changed bot input timing to %dµs", elapsed)
	}
}

func TestRoadRageBotPursuesBoostingLeader(t *testing.T) {
	settings, err := configuration.Capture([]byte(p.DefaultConfigurationJSON), "road-rage", nil)
	if err != nil {
		t.Fatal(err)
	}
	driver := newBotDriver(p.SeatIndexPlayer2, settings.Context(1), botTuningFile{}, 1)
	driver.tuning = botTuning{Accuracy: 1}
	var state simulation.State
	bot, player := &state.Cars[1], &state.Cars[0]
	bot.Lane, bot.NormalSpeed, bot.Progress = p.LaneMiddle, 100, 1000
	bot.Hp, player.Hp = 1, 3
	player.Progress = bot.Progress + 2*driver.gameplay.CarHeight
	player.Flags = p.CarFlagsNOSActive
	check := func(want p.Control) {
		t.Helper()
		if got := driver.choose(driver.observe(state), .2); got != want {
			t.Fatalf("player progress %v: got control %v, want %v", player.Progress, got, want)
		}
	}
	check(p.ControlNOS)
	player.Progress += driver.observe(state).ahead
	player.Flags = 0
	check(p.ControlNOS)
	state.Objects = []p.ObjectState{{Lane: bot.Lane, Distance: bot.Progress + 30, Flags: uint8(p.ObjectKindObstacle)}}
	check(p.ControlLeft)
	state.Objects = nil
	player.Progress = bot.Progress - 1
	check(p.ControlLeft)
	player.Progress -= driver.observe(state).ahead
	check(p.ControlNone)
}

func TestBotDrivingIgnoresUnseenTrackAndOpponentInput(t *testing.T) {
	for _, mode := range []string{"drag-race", "road-rage"} {
		t.Run(mode, func(t *testing.T) {
			settings, err := configuration.Capture([]byte(p.DefaultConfigurationJSON), mode, nil)
			if err != nil {
				t.Fatal(err)
			}
			ids := [2]p.Identity{{RoomId: 1, SeatSession: 1, PairGeneration: 1, Seat: 0}, {RoomId: 1, SeatSession: 2, PairGeneration: 1, Seat: 1}}
			run := func(hidden bool) []p.Input {
				t.Helper()
				engine, err := simulation.New(settings, 1, ids, 1)
				if err != nil {
					t.Fatal(err)
				}
				driver := newBotDriver(p.SeatIndexPlayer2, settings.Context(1), botTuningFile{}, 3)
				engine.SetInputSource(p.SeatIndexPlayer2, func(now uint64, state simulation.State) (p.Input, bool) {
					if hidden {
						state.Objects = append(state.Objects, p.ObjectState{
							Distance: state.Cars[1].Progress + 410,
							Lane:     state.Cars[1].Lane,
							Flags:    uint8(p.ObjectKindObstacle),
						})
						state.Cars[0].HeldMask = p.HeldControlsLeft
						state.Cars[0].LastInput = 23
						state.LatestPress = &simulation.Press{Seat: p.SeatIndexPlayer1, Control: p.ControlLeft, TimeUs: now}
					}
					return driver.input(now, state)
				})
				events, err := engine.AdvanceTo(.9)
				if err != nil {
					t.Fatal(err)
				}
				var accepted []p.Input
				for _, event := range events {
					if event.Type == "input" && event.Disposition == "accepted" {
						accepted = append(accepted, *event.Input)
					}
				}
				return accepted
			}
			clear, hidden := run(false), run(true)
			if len(clear) == 0 || !reflect.DeepEqual(clear, hidden) {
				t.Fatalf("identical visible road produced different driving: visible=%+v hidden=%+v", clear, hidden)
			}
		})
	}
}
