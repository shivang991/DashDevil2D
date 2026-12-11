package accounts

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

const grantSchema = `
 CREATE TABLE IF NOT EXISTS browser_grants (
 id INTEGER PRIMARY KEY,
 session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 origin TEXT NOT NULL,
 refresh TEXT NOT NULL UNIQUE,
 expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS browser_grants_session ON browser_grants(session);
 CREATE TABLE IF NOT EXISTS browser_access (
 token TEXT PRIMARY KEY,
 grant_id INTEGER NOT NULL REFERENCES browser_grants(id) ON DELETE CASCADE,
 expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS browser_access_grant ON browser_access(grant_id);
 CREATE INDEX IF NOT EXISTS browser_access_expiry ON browser_access(expires);`

type BrowserGrant struct {
	Session           Session   `json:"session"`
	AccessToken       string    `json:"accessToken"`
	RefreshToken      string    `json:"refreshToken"`
	AccessExpiresAt   time.Time `json:"accessExpiresAt"`
	AccessExpiresInMs int64     `json:"accessExpiresInMs"`
}

func BearerToken(header string) string {
	scheme, token, found := strings.Cut(header, " ")
	if !found || !strings.EqualFold(scheme, "Bearer") || len(token) != 43 {
		return ""
	}
	return token
}

func newBrowserGrant(session Session, now time.Time, lifetime time.Duration) (BrowserGrant, error) {
	access, err := newToken()
	if err != nil {
		return BrowserGrant{}, err
	}
	refresh, err := newToken()
	if err != nil {
		return BrowserGrant{}, err
	}
	return BrowserGrant{
		Session: session, AccessToken: access, RefreshToken: refresh,
		AccessExpiresAt: now.Add(lifetime).Truncate(time.Millisecond), AccessExpiresInMs: lifetime.Milliseconds(),
	}, nil
}

func (s *Store) IssueBrowserGrant(sessionID, origin string, now time.Time, lifetime time.Duration) (BrowserGrant, error) {
	session, err := s.Session(sessionID, now)
	if err != nil {
		return BrowserGrant{}, err
	}
	grant, err := newBrowserGrant(session, now, lifetime)
	if err != nil {
		return BrowserGrant{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return BrowserGrant{}, err
	}
	defer tx.Rollback()
	if grant.Session.Expires, err = extendSession(tx, sessionID, now); err != nil {
		return BrowserGrant{}, err
	}
	if _, err = tx.Exec(`DELETE FROM browser_grants WHERE session=? AND expires<=?`, sessionID, now.Unix()); err != nil {
		return BrowserGrant{}, err
	}
	row, err := tx.Exec(`INSERT INTO browser_grants(session,origin,refresh,expires) VALUES(?,?,?,?)`, sessionID, origin, TokenID(grant.RefreshToken), now.Add(Lifetime).Unix())
	if err != nil {
		return BrowserGrant{}, err
	}
	grantID, err := row.LastInsertId()
	if err != nil {
		return BrowserGrant{}, err
	}
	return writeAccess(tx, grantID, grant, now)
}

func (s *Store) RotateBrowserGrant(refresh, origin string, now time.Time, lifetime time.Duration) (BrowserGrant, error) {
	if len(refresh) != 43 {
		return BrowserGrant{}, ErrSession
	}
	var grantID int64
	var sessionID string
	digest := TokenID(refresh)
	err := s.db.QueryRow(`SELECT id,session FROM browser_grants WHERE refresh=? AND origin=? AND expires>?`, digest, origin, now.Unix()).Scan(&grantID, &sessionID)
	if errors.Is(err, sql.ErrNoRows) {
		return BrowserGrant{}, ErrSession
	}
	if err != nil {
		return BrowserGrant{}, err
	}
	session, err := s.Session(sessionID, now)
	if err != nil {
		return BrowserGrant{}, err
	}
	grant, err := newBrowserGrant(session, now, lifetime)
	if err != nil {
		return BrowserGrant{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return BrowserGrant{}, err
	}
	defer tx.Rollback()
	row, err := tx.Exec(`UPDATE browser_grants SET refresh=?,expires=? WHERE id=? AND refresh=?`, TokenID(grant.RefreshToken), now.Add(Lifetime).Unix(), grantID, digest)
	if err != nil {
		return BrowserGrant{}, err
	}
	if count, err := row.RowsAffected(); err != nil || count != 1 {
		return BrowserGrant{}, ErrSession
	}
	return writeAccess(tx, grantID, grant, now)
}

func writeAccess(tx *sql.Tx, grantID int64, grant BrowserGrant, now time.Time) (BrowserGrant, error) {
	if _, err := tx.Exec(`DELETE FROM browser_access WHERE expires<=?`, now.UnixMilli()); err != nil {
		return BrowserGrant{}, err
	}
	if _, err := tx.Exec(`INSERT INTO browser_access(token,grant_id,expires) VALUES(?,?,?)`, TokenID(grant.AccessToken), grantID, grant.AccessExpiresAt.UnixMilli()); err != nil {
		return BrowserGrant{}, err
	}
	return grant, tx.Commit()
}

func (s *Store) AuthenticateAccess(token, origin string, now time.Time) (Session, error) {
	if len(token) != 43 || origin == "" {
		return Session{}, ErrSession
	}
	row := s.db.QueryRow(`SELECT `+sessionColumns+` FROM `+sessionAccounts+`
		JOIN browser_grants g ON g.session=s.id JOIN browser_access b ON b.grant_id=g.id
		WHERE b.token=? AND b.expires>? AND g.origin=? AND s.expires>?`, TokenID(token), now.UnixMilli(), origin, now.Unix())
	return s.observeSession(row, now)
}

// RecordActivity slides the deadline for a browser that was live at the visit or input.
func (s *Store) RecordActivity(id string, at time.Time) (time.Time, error) {
	return extendSession(s.db, id, at)
}

func extendSession(db interface {
	QueryRow(string, ...any) *sql.Row
}, id string, at time.Time) (time.Time, error) {
	var expires int64
	err := db.QueryRow(`UPDATE sessions SET expires=MAX(expires,?) WHERE id=? AND expires>? RETURNING expires`, at.Add(Lifetime).Unix(), id, at.Unix()).Scan(&expires)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, ErrSession
	}
	return time.Unix(expires, 0), err
}
