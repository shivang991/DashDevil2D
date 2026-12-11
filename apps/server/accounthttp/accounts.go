package accounthttp

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"sync"
	"time"

	fiber "github.com/gofiber/fiber/v2"
	"github.com/shivang991/DashDevil2D/apps/server/accounts"
)

const sessionCookie = "__Host-dashdevil-session"

type loginAttempt struct {
	count int
	until time.Time
}
type accountAdmission struct {
	mu       sync.Mutex
	attempts map[string]loginAttempt
	hashing  chan struct{}
}

func (s *Server) accountRoutes() {
	s.adminRoutes()
	s.chatRoutes()
	s.app.Get("/api/account/history", func(c *fiber.Ctx) error {
		session, err := s.account(c)
		if err != nil {
			return accountError(c, 401, accounts.ErrSession.Error())
		}
		if session.MustChangePassword {
			return accountError(c, 403, "Change your temporary password first")
		}
		page, err := strconv.Atoi(c.Query("page", "0"))
		if err != nil || page < 0 || page > 1000000 {
			return accountError(c, 400, "Invalid history page")
		}
		result, err := s.config.Accounts.RaceHistory(session.User.ID, page)
		if err != nil {
			return accountError(c, 503, "Unable to load race history. Try again")
		}
		c.Set("Cache-Control", "no-store")
		return c.JSON(result)
	})
	s.app.Get("/api/account", func(c *fiber.Ctx) error {
		user, err := s.account(c)
		if err != nil {
			return accountError(c, 401, err.Error())
		}
		return c.JSON(user)
	})
	s.app.Post("/api/account/profile", s.updateProfile)
	s.app.Get("/api/account/avatars/:id", func(c *fiber.Ctx) error {
		c.Set("Cache-Control", "no-store")
		if s.config.Accounts == nil {
			return c.SendStatus(404)
		}
		data, err := s.config.Accounts.Avatar(c.Params("id"))
		if err != nil {
			return c.SendStatus(404)
		}
		c.Set("X-Content-Type-Options", "nosniff")
		c.Set("Content-Security-Policy", "default-src 'none'; sandbox")
		c.Type("png")
		c.Set("Cache-Control", "public, max-age=86400, immutable")
		etag := strconv.Quote(c.Params("id"))
		c.Set("ETag", etag)
		for _, candidate := range strings.Split(c.Get("If-None-Match"), ",") {
			candidate = strings.TrimSpace(candidate)
			if candidate == "*" || strings.TrimPrefix(candidate, "W/") == etag {
				return c.SendStatus(fiber.StatusNotModified)
			}
		}
		return c.Send(data)
	})
	s.app.Post("/api/account/logout", func(c *fiber.Ctx) error {
		if !s.accountMutation(c) {
			return accountError(c, 403, "Request rejected")
		}
		session, err := s.account(c)
		if err != nil {
			return accountError(c, 401, accounts.ErrSession.Error())
		}
		err = s.config.RevokeSession(session.ID)
		if err != nil {
			return accountError(c, 503, "Unable to log out. Try again")
		}
		return c.JSON(fiber.Map{"ok": true})
	})
	s.app.Post("/api/account/password", s.changePassword)
}
func accountError(c *fiber.Ctx, status int, message string) error {
	return c.Status(status).JSON(fiber.Map{"error": message})
}
func (s *Server) account(c *fiber.Ctx) (accounts.Session, error) {
	if s.config.Accounts == nil {
		return accounts.Session{}, accounts.ErrSession
	}
	return s.config.Accounts.AuthenticateAccess(accounts.BearerToken(c.Get("Authorization")), s.requestOrigin(c), s.config.Now())
}
func (s *Server) requestOrigin(c *fiber.Ctx) string {
	if from := c.Get("Origin"); from != "" {
		return from
	}
	// Same-origin GET requests omit Origin. Their target is the registered frontend.
	if c.Method() == fiber.MethodGet {
		return "https://" + c.Get("Host")
	}
	return ""
}
func (s *Server) accountMutation(c *fiber.Ctx) bool {
	return s.config.Frontends[s.requestOrigin(c)] != "" && strings.Split(c.Get("Content-Type"), ";")[0] == "application/json"
}
func (s *Server) allowLogin(ip, username string) bool {
	a := &s.accountAdmission
	a.mu.Lock()
	defer a.mu.Unlock()
	now := s.config.Now()
	for key, value := range a.attempts {
		if !now.Before(value.until) {
			delete(a.attempts, key)
		}
	}
	if len(a.attempts) > 4096 {
		return false
	}
	keys := []string{"ip:" + ip, "user:" + strings.ToLower(username)}
	for i, key := range keys {
		limit := 100
		if i == 1 {
			limit = 10
		}
		if a.attempts[key].count >= limit {
			return false
		}
	}
	for _, key := range keys {
		v := a.attempts[key]
		if v.count == 0 {
			v.until = now.Add(15 * time.Minute)
		}
		v.count++
		a.attempts[key] = v
	}
	return true
}
func (s *Server) clearLoginAttempts(username string) {
	s.accountAdmission.mu.Lock()
	delete(s.accountAdmission.attempts, "user:"+strings.ToLower(username))
	s.accountAdmission.mu.Unlock()
}
func (s *Server) changePassword(c *fiber.Ctx) error {
	if !s.accountMutation(c) {
		return accountError(c, 403, "Request rejected")
	}
	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	session, err := s.account(c)
	if err != nil {
		return accountError(c, 401, accounts.ErrSession.Error())
	}
	var request struct {
		Password        string `json:"password"`
		CurrentPassword string `json:"currentPassword"`
		authorization
	}
	if len(c.Body()) > 16384 || json.Unmarshal(c.Body(), &request) != nil || !s.validAuthorization(request.authorization) || request.Callback != s.config.Frontends[s.requestOrigin(c)] {
		return accountError(c, 400, "Enter a new password")
	}
	select {
	case s.accountAdmission.hashing <- struct{}{}:
		defer func() { <-s.accountAdmission.hashing }()
	default:
		return accountError(c, 429, "Password change busy. Try again shortly")
	}
	if !session.MustChangePassword && !s.allowLogin(c.IP(), session.Username) {
		return accountError(c, 429, "Too many attempts. Try again in 15 minutes")
	}
	handoff, err := s.reserveTransaction()
	if err != nil {
		return accountError(c, 503, "Sign-in is busy. Try again shortly")
	}
	next, token, err := s.config.Accounts.ChangePassword(session.ID, request.CurrentPassword, request.Password, s.config.Now())
	if err != nil {
		return accountError(c, 400, err.Error())
	}
	s.clearLoginAttempts(session.Username)
	s.config.RotateSession(session.ID, next)
	s.transactions[handoff] = browserTransaction{
		authorization:   request.authorization,
		expires:         s.config.Now().Add(authorizationLifetime),
		session:         next.ID,
		previousSession: session.ID,
		newCookie:       token,
	}
	return c.JSON(fiber.Map{"continueUrl": "/api/auth/continue?transaction=" + handoff})
}

func (s *Server) updateProfile(c *fiber.Ctx) error {
	if !s.accountMutation(c) {
		return accountError(c, 403, "Request rejected")
	}
	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	session, err := s.account(c)
	if err != nil {
		return accountError(c, 401, accounts.ErrSession.Error())
	}
	if session.MustChangePassword {
		return accountError(c, 403, "Change your temporary password first")
	}
	var request struct {
		Username *string `json:"username"`
		Avatar   *string `json:"avatar"`
	}
	if len(c.Body()) > 3*1024*1024 || json.Unmarshal(c.Body(), &request) != nil {
		return accountError(c, 400, "Invalid profile")
	}
	if request.Username != nil && *request.Username != session.Username {
		return accountError(c, 403, "Only admins can change usernames through user management")
	}
	var avatar *[]byte
	if request.Avatar != nil {
		data, err := base64.StdEncoding.DecodeString(*request.Avatar)
		if err != nil {
			return accountError(c, 400, "Invalid avatar")
		}
		avatar = &data
	}
	next, err := s.config.Accounts.UpdateProfile(session.ID, avatar, s.config.Now())
	if err != nil {
		status := 400
		if errors.Is(err, accounts.ErrUsernameConflict) {
			status = 409
		}
		return accountError(c, status, err.Error())
	}
	s.multiplayer.PublishProfile(next.User)
	s.config.CleanupAvatars()
	return c.JSON(next)
}
