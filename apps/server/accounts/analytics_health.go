package accounts

type endings struct {
	Normal     int      `json:"normal"`
	Forfeits   int      `json:"forfeits"`
	Abandoned  int      `json:"abandoned"`
	Pending    int      `json:"pending"`
	Completion *float64 `json:"completion"`
}

func (e *endings) add(r raceSample) {
	switch {
	case !r.outcome.Valid:
		e.Pending++
	case r.outcome.Int64 == 3:
		e.Abandoned++
	case r.forfeit():
		e.Forfeits++
	default:
		e.Normal++
	}
}
func (e *endings) finish() { e.Completion = ratio(e.Normal, e.Normal+e.Forfeits+e.Abandoned) }

type healthPoint struct {
	At int64 `json:"at"`
	endings
}
type healthData struct {
	analyticsBase
	endings
	Reasons map[string]int `json:"reasons"`
	Series  []healthPoint  `json:"series"`
}

func (d dashboard) health(s *Store) (healthData, error) {
	out := healthData{analyticsBase: d.analyticsBase, Reasons: map[string]int{}, Series: make([]healthPoint, len(d.dates))}
	for i, t := range d.dates {
		out.Series[i].At = t.UnixMilli()
	}
	reasons := map[string]string{"0": "Finish", "1": "HP", "2": "Deadline", "3": "Explicit leave", "4": "Disconnect", "5": "Both disconnected", "6": "Server lag", "7": "Maintenance", "server_restart": "Server restart"}
	err := d.eachRace(s, d.start, func(r raceSample) {
		out.add(r)
		out.Series[d.bucket(r.at)].add(r)
		if r.outcome.Valid {
			name := reasons[r.reason]
			if name == "" {
				name = "Unknown"
			}
			out.Reasons[name]++
		}
	})
	out.finish()
	for i := range out.Series {
		out.Series[i].finish()
	}
	return out, err
}
