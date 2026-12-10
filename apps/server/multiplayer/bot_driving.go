package multiplayer

import (
	"math"
	"math/rand/v2"

	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
	"github.com/shivang991/DashDevil2D/apps/server/simulation"
)

type botDriver struct {
	index        p.SeatIndex
	mode         p.Mode
	gameplay     p.Gameplay
	tuning       botTuning
	random       *rand.Rand
	refreshAfter uint64
	reactAt      uint64
	releaseAt    uint64
	refreshAt    uint64
	plan         p.Control
	chasingBoost bool
}

func setBotDriver(r *room, index p.SeatIndex, tuning botTuningFile) {
	// Use a separate stream from the track generator and each other round.
	driver := newBotDriver(index, r.settings.Context(1), tuning, rand.Uint64())
	r.engine.SetInputSource(index, driver.input)
}

func newBotDriver(index p.SeatIndex, context p.Context, tuning botTuningFile, seed uint64) *botDriver {
	return &botDriver{
		index:        index,
		mode:         context.Mode,
		gameplay:     context.Gameplay,
		tuning:       tuning.current(),
		random:       rand.New(rand.NewPCG(seed, seed^0xa12e375d9b134acf)),
		refreshAfter: uint64(context.Connection.ControlRefreshInterval * 1e6),
	}
}

func (b *botDriver) input(now uint64, state simulation.State) (p.Input, bool) {
	car := state.Cars[b.index]
	if car.HeldMask&(p.HeldControlsLeft|p.HeldControlsRight) != 0 {
		if now >= b.releaseAt {
			return p.Input{Intent: p.InputIntentRelease, Control: car.Controls}, true
		}
		return p.Input{}, false
	}

	if b.reactAt != 0 && now >= b.reactAt {
		boosting := car.HeldMask&p.HeldControlsNOS != 0
		if boosting && b.plan != p.ControlNOS {
			// Release NOS first, then use a separate steering press on the next tick.
			return p.Input{Intent: p.InputIntentRelease, Control: p.ControlNOS}, true
		}
		plan := b.plan
		b.reactAt = 0
		if plan == p.ControlNOS && !boosting && car.Phase == p.MovementPhaseSteady {
			b.refreshAt = now + b.refreshAfter
			return p.Input{Intent: p.InputIntentPress, Control: p.ControlNOS, HeldMask: p.HeldControlsNOS}, true
		}
		if (plan == p.ControlLeft || plan == p.ControlRight) &&
			car.Phase == p.MovementPhaseSteady && now >= car.NextShiftUs {
			validLane := plan == p.ControlLeft && car.Lane > p.LaneLeft || plan == p.ControlRight && car.Lane < p.LaneRight
			// Tailgating is visible on the road. Wait when the car is blocked
			// to avoid repeated presses with no intended change of lane.
			rival := state.Cars[1-b.index]
			gap := rival.Progress - car.Progress
			blocked := gap > 0 && gap <= b.gameplay.CarHeight && math.Abs(rival.Lateral-car.Lateral) < b.gameplay.CarWidth
			if validLane && !blocked {
				b.releaseAt = now + 50000
				return p.Input{Intent: p.InputIntentPress, Control: plan, HeldMask: p.HeldControlsLeft << (plan - 1)}, true
			}
		}
	}
	if b.reactAt == 0 {
		reaction := float64(b.tuning.ReactionMS) * (1 + b.random.Float64()*.15)
		b.reactAt = now + uint64(reaction*1000)
		b.plan = b.choose(b.observe(state), reaction/1000)
	}
	if car.Flags&p.CarFlagsNOSActive != 0 && now >= b.refreshAt {
		b.refreshAt = now + b.refreshAfter
		return p.Input{Intent: p.InputIntentRefresh, Control: p.ControlNOS, HeldMask: p.HeldControlsNOS}, true
	}
	return p.Input{}, false
}

type botRoadObject struct {
	lane     p.Lane
	kind     p.ObjectKind
	distance float64
}

type botRoadView struct {
	car       p.Car
	rival     *botRivalView
	objects   []botRoadObject
	ahead     float64
	elapsedUs uint64
}

type botRivalView struct {
	gap       float64
	boosting  bool
	lateral   float64
	health    uint32
	protected bool
}

func (b *botDriver) observe(state simulation.State) botRoadView {
	g := b.gameplay
	// RaceView's 560×600 canvas and MultiplayerRaceDrawing's camera projection.
	// The engine generates additional track beyond these limits for collision and replay.
	const width, height, cameraY = 560, 600, 600 * .76
	scale := max(width/(g.LaneSpacing*3.9), cameraY/(g.MaxRoadSpeed*g.AccelSpeedMultiplier+g.CarHeight/2))
	view := botRoadView{car: state.Cars[b.index], ahead: cameraY / scale, elapsedUs: state.TimeUs}
	rival := state.Cars[1-b.index]
	gap := rival.Progress - view.car.Progress
	if gap >= -(height-cameraY)/scale && gap <= view.ahead {
		view.rival = &botRivalView{gap: gap, lateral: rival.Lateral, health: rival.Hp,
			boosting: rival.Flags&p.CarFlagsNOSActive != 0, protected: rival.ProtectionUs > state.TimeUs}
	}
	for _, object := range state.Objects {
		distance := object.Distance - view.car.Progress
		if distance <= 0 || distance > view.ahead {
			continue
		}
		kind := p.ObjectKind(object.Flags & p.ObjectFlagsKindMask)
		spent := uint8(p.ObjectFlagsSharedConsumed)
		if kind == p.ObjectKindObstacle {
			spent = p.ObjectFlagsSpentPlayer1 << b.index
		}
		if object.Flags&spent == 0 && (kind == p.ObjectKindObstacle || kind == p.ObjectKindHeart) {
			view.objects = append(view.objects, botRoadObject{lane: object.Lane, kind: kind, distance: distance})
		}
	}
	return view
}

func (b *botDriver) choose(view botRoadView, reactionSeconds float64) p.Control {
	car, g := view.car, b.gameplay
	lane := int(car.Lane)
	speed := car.NormalSpeed
	if car.Flags&p.CarFlagsNOSActive != 0 {
		speed *= g.AccelSpeedMultiplier
	}
	var obstacle [3]float64
	var score [3]float64
	for i := range obstacle {
		obstacle[i] = math.Inf(1)
	}
	for _, object := range view.objects {
		if b.random.Float64() >= b.tuning.Accuracy {
			continue
		}
		if object.kind == p.ObjectKindObstacle {
			obstacle[object.lane] = min(obstacle[object.lane], object.distance)
			continue
		}
		if float64(car.Hp) < g.MaxHealth && object.distance > speed*reactionSeconds {
			score[object.lane] = max(score[object.lane], 2-object.distance/view.ahead)
		}
	}
	// Leave time for a fresh observation and a lane shift when already boosting.
	boostWindow := car.NormalSpeed*g.AccelSpeedMultiplier*(2*reactionSeconds+g.LaneShiftDuration) + g.CarHeight/2
	dodgeWindow := speed*(2*reactionSeconds+g.LaneShiftDuration) + (g.CarHeight+g.ObstacleH)/2
	for i, distance := range obstacle {
		if distance < dodgeWindow && car.ProtectionUs <= view.elapsedUs+uint64(distance/speed*1e6) {
			score[i] -= 4 + 4*(1-distance/dodgeWindow)
		}
		if i != lane {
			score[i] -= .55 // Prefer holding a line when adjacent lanes offer little benefit.
		}
	}

	shouldBoost := b.mode == p.ModeDragRace || b.roadRageStrategy(view, &score)
	shouldBoost = shouldBoost && obstacle[lane] >= boostWindow
	best := lane
	actions := []p.Control{p.ControlNone, p.ControlNOS}
	for i := max(0, lane-1); i <= min(2, lane+1); i++ {
		if i == lane {
			continue
		}
		actions = append(actions, steeringToward(lane, i))
		if score[i] > score[best] {
			best = i
		}
	}
	if b.random.Float64() < b.tuning.MistakeProbability {
		return actions[b.random.IntN(len(actions))]
	}
	if best != lane {
		return steeringToward(lane, best)
	}
	if shouldBoost {
		return p.ControlNOS
	}
	return p.ControlNone
}

func steeringToward(lane, target int) p.Control {
	if target < lane {
		return p.ControlLeft
	}
	return p.ControlRight
}

func (b *botDriver) roadRageStrategy(view botRoadView, score *[3]float64) bool {
	rival, car, g := view.rival, view.car, b.gameplay
	if rival == nil || b.random.Float64() >= b.tuning.Accuracy {
		return b.chasingBoost
	}
	// Keep chasing if a boosting rival pulls beyond the visible road.
	b.chasingBoost = rival.gap > 0 && rival.boosting
	lane := max(0, min(2, int(math.Round(rival.lateral/g.LaneSpacing))+1))
	attack := !rival.protected && (car.ProtectionUs > view.elapsedUs ||
		(car.Hp >= rival.health && b.random.Float64() < b.tuning.Aggression) ||
		(car.Hp < rival.health && view.elapsedUs >= uint64(g.TimeLimit*.7*1e6)))
	if math.Abs(rival.gap) < 1.5*g.CarHeight {
		for i := range score {
			proximity := 2 - math.Abs(float64(lane-i))
			if attack {
				score[i] += proximity * (1 + b.tuning.Aggression)
			} else {
				score[i] -= proximity * 1.8
			}
		}
	}
	// Close the gap to an opponent in reach, or pull away when protecting HP.
	return b.chasingBoost || rival.gap > g.CarHeight || (!attack && rival.gap <= 0 && rival.gap > -2*g.CarHeight)
}
