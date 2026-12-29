package accounts

import (
	"database/sql"
	"time"
)

type socialCounts struct {
	Messages   int      `json:"messages"`
	Senders    int      `json:"senders"`
	Challenges int      `json:"challenges"`
	Acceptance *float64 `json:"acceptance"`
	accepted   int
	writers    map[int64]bool
}

func (c *socialCounts) add(sender int64, challenge sql.NullBool) {
	if challenge.Valid {
		c.Challenges++
		if challenge.Bool {
			c.accepted++
		}
		return
	}
	c.Messages++
	if sender != 0 {
		if c.writers == nil {
			c.writers = map[int64]bool{}
		}
		c.writers[sender] = true
	}
}
func (c *socialCounts) finish() {
	c.Senders = len(c.writers)
	c.Acceptance = ratio(c.accepted, c.Challenges)
}

type socialPoint struct {
	At int64 `json:"at"`
	socialCounts
}
type socialData struct {
	analyticsBase
	socialCounts
	Series []socialPoint `json:"series"`
}

func (d dashboard) social(s *Store) (socialData, error) {
	out := socialData{analyticsBase: d.analyticsBase, Series: make([]socialPoint, len(d.dates))}
	for i, t := range d.dates {
		out.Series[i].At = t.UnixMilli()
	}
	const chunk = 128
	var cursor int64
	for {
		rows, err := s.db.Query(`SELECT m.id,m.created_at,COALESCE(p.account_id,0),c.accepted
 FROM chat_messages m CROSS JOIN chat_people p ON p.id=m.sender
 LEFT JOIN chat_challenges c ON c.message=m.id
 WHERE m.id>? AND m.created_at>=? AND m.created_at<? ORDER BY m.id LIMIT ?`, cursor, d.start.UnixMilli(), d.end.UnixMilli(), chunk)
		if err != nil {
			return out, err
		}
		count := 0
		for rows.Next() {
			var sender, ms int64
			var challenge sql.NullBool
			if err = rows.Scan(&cursor, &ms, &sender, &challenge); err != nil {
				rows.Close()
				return out, err
			}
			count++
			if sender != 0 && d.users[sender].ID == 0 {
				continue
			}
			out.add(sender, challenge)
			out.Series[d.bucket(time.UnixMilli(ms))].add(sender, challenge)
		}
		if err = rows.Err(); err != nil {
			return out, err
		}
		if count < chunk {
			break
		}
	}
	out.finish()
	for i := range out.Series {
		out.Series[i].finish()
	}
	return out, nil
}
