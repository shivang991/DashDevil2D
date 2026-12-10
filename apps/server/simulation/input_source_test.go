package simulation_test

import (
	"math"
	"reflect"
	"testing"

	"github.com/shivang991/DashDevil2D/apps/server/configuration"
	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
	"github.com/shivang991/DashDevil2D/apps/server/simulation"
)

func TestInputSourceUsesCanonicalTickAndDispositions(t *testing.T) {
	cfg, err := configuration.Capture([]byte(p.DefaultConfigurationJSON), "road-rage", nil)
	if err != nil {
		t.Fatal(err)
	}
	ids := [2]p.Identity{{RoomId: 1, SeatSession: 1, PairGeneration: 1, Seat: 0}, {RoomId: 1, SeatSession: 2, PairGeneration: 1, Seat: 1}}
	play := func(times []float64) (simulation.State, []simulation.Observation) {
		engine, err := simulation.New(cfg, 1, ids, 1)
		if err != nil {
			t.Fatal(err)
		}
		engine.SetInputSource(p.SeatIndexPlayer2, func(timeUs uint64, _ simulation.State) (p.Input, bool) {
			switch timeUs {
			case 100000:
				return p.Input{Intent: p.InputIntentPress, Control: p.ControlNOS}, true
			case 250000:
				return p.Input{Intent: p.InputIntentRelease, Control: p.ControlNOS}, true
			case 300000:
				return p.Input{Intent: p.InputIntentPress, Control: p.ControlLeft}, true
			}
			return p.Input{}, false
		})
		var inputs []simulation.Observation
		for _, seconds := range times {
			events, err := engine.AdvanceTo(seconds)
			if err != nil {
				t.Fatal(err)
			}
			for _, event := range events {
				if event.Type == "input" {
					inputs = append(inputs, event)
				}
			}
		}
		return engine.Snapshot(), inputs
	}
	step, inputs := play([]float64{.12, .26, .31, .5})
	batch, batchedInputs := play([]float64{.5})
	if !reflect.DeepEqual(step, batch) || !reflect.DeepEqual(inputs, batchedInputs) {
		t.Fatal("server polling schedule changed the race")
	}
	if len(inputs) != 3 {
		t.Fatalf("got %d input dispositions, want 3", len(inputs))
	}
	for i, timeUs := range []uint64{100000, 250000, 300000} {
		input := inputs[i]
		if input.TimeUs != timeUs || *input.Seat != p.SeatIndexPlayer2 || *input.Sequence != uint32(i+1) || input.Disposition != "accepted" {
			t.Fatalf("input %d: %+v", i, input)
		}
	}
	if car := step.Cars[1]; math.Abs(car.Progress-260) > 1e-8 || car.Lane != p.LaneMiddle {
		t.Fatalf("NOS and steering did not use normal physics: %+v", car)
	}
	if press := step.LatestPress; press == nil || press.Control != p.ControlLeft || press.Sequence != 3 {
		t.Fatalf("Road Rage latest press: %+v", press)
	}
}
