// Package accounts owns durable credentials and opaque browser sessions.
package accounts

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
	_ "modernc.org/sqlite"
)

const Lifetime = 30 * 24 * time.Hour

var ErrCredentials = errors.New("Invalid username or password")
var ErrSession = errors.New("Session expired. Please log in again")
var ErrPassword = errors.New("Password must contain 6–1024 characters")
var usernamePattern = regexp.MustCompile(`^[A-Za-z0-9_]{3,24}$`)

type User struct {
	ID                 int64  `json:"id"`
	Username           string `json:"username"`
	Avatar             string `json:"avatar"`
	Admin              bool   `json:"admin"`
	MustChangePassword bool   `json:"mustChangePassword"`
}
type Session struct {
	User
	ID      string    `json:"-"` // SHA-256 digest of the browser cookie; safe internal binding
	Expires time.Time `json:"expires"`
}
type Store struct{ db *sql.DB }

func Open(path string) (*Store, error) {
	if path == "" {
		return nil, errors.New("account database path required")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	file.Close()
	if err := os.Chmod(path, 0600); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS accounts (
 id INTEGER PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
 password_hash TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0,
 must_change INTEGER NOT NULL DEFAULT 0);
 CREATE UNIQUE INDEX IF NOT EXISTS single_admin ON accounts(admin) WHERE admin=1;
 CREATE TABLE IF NOT EXISTS sessions (
 id TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS account_sessions ON sessions(account_id);
 CREATE TABLE IF NOT EXISTS account_activity(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 created_at INTEGER, last_seen_at INTEGER);
 INSERT OR IGNORE INTO account_activity(account_id) SELECT id FROM accounts;
 CREATE TABLE IF NOT EXISTS avatars(id TEXT PRIMARY KEY, content BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS profiles(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, avatar TEXT NOT NULL REFERENCES avatars(id));`)
	if err != nil {
		db.Close()
		return nil, err
	}
	if _, err = db.Exec(historySchema + grantSchema); err != nil {
		db.Close()
		return nil, err
	}
	store := &Store{db: db}
	if err := store.initChat(); err != nil {
		db.Close()
		return nil, err
	}
	return store, nil
}
func (s *Store) Close() error { return s.db.Close() }
func Validate(username, password string) error {
	if !usernamePattern.MatchString(username) {
		return errors.New("Username must contain 3–24 letters, digits, or underscores")
	}
	return validatePassword(password)
}
func validatePassword(password string) error {
	n := utf8.RuneCountInString(password)
	if !utf8.ValidString(password) || n < 6 || n > 1024 {
		return ErrPassword
	}
	return nil
}
func passwordHash(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hash := argon2.IDKey([]byte(password), salt, 3, 64*1024, 4, 32)
	return base64.RawStdEncoding.EncodeToString(append(salt, hash...)), nil
}
func passwordMatches(encoded, password string) bool {
	raw, err := base64.RawStdEncoding.DecodeString(encoded)
	if err != nil || len(raw) != 48 {
		raw = make([]byte, 48)
	}
	hash := argon2.IDKey([]byte(password), raw[:16], 3, 64*1024, 4, 32)
	return subtle.ConstantTimeCompare(raw[16:], hash) == 1
}
func (s *Store) Bootstrap(username, password string) error {
	return s.create(username, password, true, false)
}

// BootstrapTemporaryPassword requires the admin to replace the setup credential.
func (s *Store) BootstrapTemporaryPassword(username, password string) error {
	return s.create(username, password, true, true)
}

// CreateTemporary creates a credential that must be replaced at first login.
// No public registration endpoint is provided.
func (s *Store) CreateTemporary(username, password string) error {
	return s.create(username, password, false, true)
}
func (s *Store) create(username, password string, admin, temporary bool) error {
	if err := Validate(username, password); err != nil {
		return err
	}
	hash, err := passwordHash(password)
	if err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`INSERT INTO accounts(username,password_hash,admin,must_change) VALUES(?,?,?,?)`, username, hash, admin, temporary)
	if err != nil {
		return errors.New("Account already exists or admin already configured")
	}
	id, err := result.LastInsertId()
	if err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO account_activity(account_id,created_at) VALUES(?,?)`, id, time.Now().UTC().Unix()); err != nil {
		return err
	}
	return tx.Commit()
}
func TokenID(token string) string {
	sum := sha256.Sum256([]byte(token))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
func newToken() (string, error) {
	raw := make([]byte, 32)
	_, err := rand.Read(raw)
	return base64.RawURLEncoding.EncodeToString(raw), err
}

type VerifiedLogin struct {
	id           int64
	passwordHash string
}

func (s *Store) VerifyLogin(username, password string) (VerifiedLogin, error) {
	var login VerifiedLogin
	if len(username) > 24 || len(password) > 4096 {
		return VerifiedLogin{}, ErrCredentials
	}
	err := s.db.QueryRow(`SELECT id,password_hash FROM accounts WHERE username=?`, username).Scan(&login.id, &login.passwordHash)
	// Unknown accounts perform the same expensive work as known accounts.
	matches := passwordMatches(login.passwordHash, password)
	if err != nil || !matches {
		return VerifiedLogin{}, ErrCredentials
	}
	return login, nil
}

func (s *Store) StartBrowserSession(login VerifiedLogin, now time.Time) (Session, string, error) {
	token, err := newToken()
	if err != nil {
		return Session{}, "", err
	}
	id := TokenID(token)
	result, err := s.db.Exec(`INSERT INTO sessions(id,account_id,expires) SELECT ?,id,? FROM accounts WHERE id=? AND password_hash=?`, id, now.Add(Lifetime).Unix(), login.id, login.passwordHash)
	if err != nil {
		return Session{}, "", err
	}
	n, err := result.RowsAffected()
	if err != nil || n != 1 {
		return Session{}, "", ErrCredentials
	}
	session, err := s.Session(id, now)
	return session, token, err
}

func (s *Store) Login(username, password string, now time.Time) (Session, string, error) {
	login, err := s.VerifyLogin(username, password)
	if err != nil {
		return Session{}, "", err
	}
	return s.StartBrowserSession(login, now)
}

func (s *Store) Authenticate(token string, now time.Time) (Session, error) {
	if len(token) != 43 {
		return Session{}, ErrSession
	}
	return s.Session(TokenID(token), now)
}

const sessionColumns = `s.id,a.id,a.username,a.admin,a.must_change,s.expires,COALESCE(p.avatar,'')`
const sessionAccounts = `sessions s JOIN accounts a ON a.id=s.account_id LEFT JOIN profiles p ON p.account_id=a.id`

func (s *Store) Session(id string, now time.Time) (Session, error) {
	row := s.db.QueryRow(`SELECT `+sessionColumns+` FROM `+sessionAccounts+` WHERE s.id=? AND s.expires>?`, id, now.Unix())
	return s.observeSession(row, now)
}

func (s *Store) observeSession(row *sql.Row, now time.Time) (Session, error) {
	var result Session
	var expires int64
	err := row.Scan(&result.ID, &result.User.ID, &result.Username, &result.Admin, &result.MustChangePassword, &expires, &result.Avatar)
	if errors.Is(err, sql.ErrNoRows) {
		return Session{}, ErrSession
	}
	if err != nil {
		return Session{}, err
	}
	result.Expires = time.Unix(expires, 0)
	// Observed authenticated requests, never a claim of current online presence.
	if _, err = s.db.Exec(`UPDATE account_activity SET last_seen_at=MAX(COALESCE(last_seen_at,0),?) WHERE account_id=?`, now.Unix(), result.User.ID); err != nil {
		return Session{}, err
	}
	return result, nil
}
func (s *Store) Revoke(id string) error {
	_, err := s.db.Exec(`DELETE FROM sessions WHERE id=?`, id)
	return err
}
func (s *Store) RevokeAccount(accountID int64) error {
	_, err := s.db.Exec(`DELETE FROM sessions WHERE account_id=?`, accountID)
	return err
}

type PreparedPasswordChange struct {
	previous Session
	oldHash  string
	newHash  string
}

// PreparePasswordChange checks and hashes the credential without locking browser mutations.
func (s *Store) PreparePasswordChange(session Session, current, password string) (PreparedPasswordChange, error) {
	if err := validatePassword(password); err != nil {
		return PreparedPasswordChange{}, err
	}
	if len(current) > 4096 {
		return PreparedPasswordChange{}, ErrCredentials
	}
	change := PreparedPasswordChange{previous: session}
	if err := s.db.QueryRow(`SELECT password_hash FROM accounts WHERE id=?`, session.User.ID).Scan(&change.oldHash); err != nil {
		return PreparedPasswordChange{}, err
	}
	if session.MustChangePassword {
		if passwordMatches(change.oldHash, password) {
			return PreparedPasswordChange{}, errors.New("Choose a different password")
		}
	} else if !passwordMatches(change.oldHash, current) {
		return PreparedPasswordChange{}, errors.New("Current password is incorrect")
	}
	hash, err := passwordHash(password)
	change.newHash = hash
	return change, err
}

// ApplyPasswordChange revalidates the retired credential and live browser session.
func (s *Store) ApplyPasswordChange(change PreparedPasswordChange, now time.Time) (Session, string, error) {
	id := change.previous.ID
	session, err := s.Session(id, now)
	if err != nil {
		return Session{}, "", err
	}
	token, err := newToken()
	if err != nil {
		return Session{}, "", err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Session{}, "", err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`UPDATE accounts SET password_hash=?,must_change=0 WHERE id=? AND password_hash=? AND EXISTS(SELECT 1 FROM sessions WHERE id=? AND expires>?)`, change.newHash, session.User.ID, change.oldHash, id, now.Unix())
	if err != nil {
		return Session{}, "", err
	}
	n, _ := result.RowsAffected()
	if n != 1 {
		return Session{}, "", ErrSession
	}
	session.ID = TokenID(token)
	session.MustChangePassword = false
	session.Expires = time.Unix(now.Add(Lifetime).Unix(), 0)
	if _, err = tx.Exec(`INSERT INTO sessions(id,account_id,expires) VALUES(?,?,?)`, session.ID, session.User.ID, session.Expires.Unix()); err != nil {
		return Session{}, "", err
	}
	if _, err = tx.Exec(`UPDATE browser_grants SET session=? WHERE session=?`, session.ID, id); err != nil {
		return Session{}, "", err
	}
	if _, err = tx.Exec(`UPDATE chat_presence SET session=? WHERE session=?`, session.ID, id); err != nil {
		return Session{}, "", err
	}
	if _, err = tx.Exec(`DELETE FROM sessions WHERE account_id=? AND id<>?`, session.User.ID, session.ID); err != nil {
		return Session{}, "", err
	}
	return session, token, tx.Commit()
}
