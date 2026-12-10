package simulation

import "github.com/shivang991/DashDevil2D/apps/server/protocol"

// SetInputSource installs a server-owned controller. Only control, intent and
// the refresh mask are taken from its inputs. Authentication and sequencing
// belong to the engine just as they do for an attached player's input stream.
func (e *Engine) SetInputSource(seat protocol.SeatIndex, source func(timeUs uint64, snapshot State) (protocol.Input, bool)) {
	e.inputSources[seat] = source
}

func (e *Engine) pollInputSources(timeUs uint64, before State) {
	// Wait for canonical contact and damage to commit before observing.
	if e.committed != nil {
		return
	}
	for seat, source := range e.inputSources {
		if source == nil || !e.connected[seat] || e.resets[seat] != nil || e.tokens[seat] < 1 ||
			len(e.pending) >= int(e.connections[0].InputBurst+e.connections[1].InputBurst) {
			continue
		}
		input, send := source(timeUs, before)
		if !send {
			continue
		}
		id := e.identities[seat]
		input.Identity = id
		input.Round = protocol.Round{RoundId: e.roundID, InputGeneration: e.state.Cars[seat].InputGeneration}
		input.Sequence = e.sequences[seat] + 1
		e.Submit(id, input)
	}
}
