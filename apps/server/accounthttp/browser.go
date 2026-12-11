package accounthttp

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"html/template"
	"net/url"
	"regexp"
	"strings"
	"time"

	fiber "github.com/gofiber/fiber/v2"
	"github.com/shivang991/DashDevil2D/apps/server/accounts"
)

const (
	authorizationLifetime = 2 * time.Minute
	formLifetime          = 15 * time.Minute
	cookieLifetime        = 400 * 24 * time.Hour
	maxTransactions       = 4096
)

type authorization struct {
	Callback  string `json:"callback"`
	State     string `json:"state"`
	Challenge string `json:"challenge"`
}

type browserTransaction struct {
	authorization
	expires time.Time
	session string
	// A password handoff sets a new cookie only in the initiating browser.
	previousSession string
	newCookie       string
	passwordChange  *accounts.PreparedPasswordChange
}

var (
	browserNonce = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
	pkceVerifier = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)
)

var signInPage = template.Must(template.New("sign in").Parse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · DashDevil</title>
<script src="/api/auth/sign-in.js" defer></script>
<style>
:root { color-scheme: dark; font: 100% system-ui, sans-serif; background: #12151c; color: #f5f4fd; }
body { min-height: 100svh; display: grid; place-items: center; margin: 0; }
main { width: min(25rem, calc(100% - 3rem)); box-sizing: border-box; padding: 1.75rem; border: 1px solid #414650; background: #1c222c; }
h1 { margin: 0 0 1rem; }
form { display: grid; gap: 0.75rem; }
label { display: grid; gap: 0.375rem; }
input, button { font: inherit; padding: 0.625rem; border: 1px solid #656a76; }
button { cursor: pointer; }
button[type=submit]:first-child { background: #ffe358; color: #19160d; border-color: #ffe358; font-weight: 700; }
[role=alert] { color: #ffd49d; }
</style>
</head>
<body>
<main>
<h1>Sign in to DashDevil</h1>
{{if .Message}}<p role="alert">{{.Message}}</p>{{end}}
<form method="post" action="/api/auth/login">
<input type="hidden" name="transaction" value="{{.Transaction}}">
<label>Username <input name="username" value="{{.Username}}" autocomplete="username" required maxlength="24"></label>
<label>Password <input name="password" type="password" autocomplete="current-password" required></label>
<div><button type="submit">Login</button> <button type="submit" name="action" value="cancel" formnovalidate>Cancel</button></div>
</form>
</main>
</body>
</html>`))

const browserSignIn = `
const form = document.querySelector("form");
const lockName = "dashdevil-browser-sign-in";
if (navigator.locks) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = new URLSearchParams(new FormData(form, event.submitter));
    const buttons = form.querySelectorAll("button");
    for (const button of buttons) button.disabled = true;
    try {
      // Keep the lock until fetch has delivered the first-party Set-Cookie.
      const result = await navigator.locks.request(lockName, async () => {
        const response = await fetch(form.getAttribute("action"), {
          method: "POST",
          body: fields,
          headers: { Accept: "application/json" },
          credentials: "same-origin",
          mode: "same-origin",
        });
        return response.json();
      });
      if (result.redirect) {
        location.replace(result.redirect);
        return;
      }
      showError(result.error);
    } catch {
      showError("Sign-in unavailable. Try again shortly");
    }
    for (const button of buttons) button.disabled = false;
  });
}
function showError(message) {
  let alert = document.querySelector('[role="alert"]');
  if (!alert) {
    alert = document.createElement("p");
    alert.setAttribute("role", "alert");
    form.before(alert);
  }
  alert.textContent = message;
}
`

func (s *Server) browserRoutes() {
	s.app.Get("/api/auth/authorize", s.authorize)
	s.app.Post("/api/auth/login", s.browserLogin)
	s.app.Get("/api/auth/sign-in.js", func(c *fiber.Ctx) error {
		c.Set("X-Content-Type-Options", "nosniff")
		return c.Type("js").SendString(browserSignIn)
	})
	s.app.Get("/api/auth/continue", s.continuePassword)
	s.app.Post("/api/auth/exchange", s.exchange)
	s.app.Post("/api/auth/refresh", s.refresh)
	s.app.Post("/api/auth/activity", s.activity)
}

func (s *Server) validAuthorization(a authorization) bool {
	callback, err := url.Parse(a.Callback)
	return err == nil && s.config.Frontends[callback.Scheme+"://"+callback.Host] == a.Callback && a.Callback != "" && browserNonce.MatchString(a.State) && browserNonce.MatchString(a.Challenge)
}

func navigateCallback(c *fiber.Ctx, a authorization, param, value string) error {
	target, _ := url.Parse(a.Callback)
	query := target.Query()
	query.Set("state", a.State)
	query.Set(param, value)
	target.RawQuery = query.Encode()
	if c.Method() == fiber.MethodPost && c.Get("Accept") == "application/json" {
		return c.JSON(fiber.Map{"redirect": target.String()})
	}
	return c.Redirect(target.String(), fiber.StatusFound)
}

func randomNonce() (string, error) {
	var random [32]byte
	_, err := rand.Read(random[:])
	return base64.RawURLEncoding.EncodeToString(random[:]), err
}

// These short-lived transactions share the server authentication lock with revocation.
func (s *Server) reserveTransaction() (string, error) {
	now := s.config.Now()
	for key, entry := range s.transactions {
		if !now.Before(entry.expires) {
			delete(s.transactions, key)
		}
	}
	if len(s.transactions) >= maxTransactions {
		return "", errors.New("authorization capacity exceeded")
	}
	return randomNonce()
}

func (s *Server) issueCode(c *fiber.Ctx, a authorization, sessionID string) error {
	code, err := s.reserveTransaction()
	if err != nil {
		return accountError(c, 503, "Sign-in is busy. Try again shortly")
	}
	s.transactions[code] = browserTransaction{authorization: a, session: sessionID, expires: s.config.Now().Add(authorizationLifetime)}
	return navigateCallback(c, a, "code", code)
}

func setBrowserCookie(c *fiber.Ctx, token string) {
	// The database enforces the sliding 30-day deadline. A longer cookie lets
	// gameplay extend that deadline even on frontends where only top-level
	// navigations can write the backend's first-party cookie.
	c.Cookie(&fiber.Cookie{Name: sessionCookie, Value: token, Path: "/", Secure: true, HTTPOnly: true, SameSite: "Lax", MaxAge: int(cookieLifetime.Seconds())})
}

func (s *Server) authorize(c *fiber.Ctx) error {
	a := authorization{strings.Clone(c.Query("callback")), strings.Clone(c.Query("state")), strings.Clone(c.Query("challenge"))}
	prompt := c.Query("prompt")
	if !s.validAuthorization(a) || (prompt != "" && prompt != "login" && prompt != "none") {
		return accountError(c, 400, "Invalid authorization request")
	}
	if s.config.Accounts == nil {
		if prompt == "none" {
			return navigateCallback(c, a, "error", "login_required")
		}
		return accountError(c, 503, "Accounts unavailable")
	}
	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	token := c.Cookies(sessionCookie)
	now := s.config.Now()
	if session, err := s.config.Accounts.Authenticate(token, now); err == nil {
		setBrowserCookie(c, token)
		return s.issueCode(c, a, session.ID)
	}
	if prompt == "none" {
		return navigateCallback(c, a, "error", "login_required")
	}
	form, err := s.reserveTransaction()
	if err != nil {
		return accountError(c, 503, "Sign-in is busy. Try again shortly")
	}
	s.transactions[form] = browserTransaction{authorization: a, expires: now.Add(formLifetime)}
	return renderSignIn(c, fiber.StatusOK, a.Callback, form, "", "")
}

func renderSignIn(c *fiber.Ctx, status int, callback, transaction, username, message string) error {
	if c.Get("Accept") == "application/json" {
		return accountError(c, status, message)
	}
	var html bytes.Buffer
	if err := signInPage.Execute(&html, struct{ Transaction, Username, Message string }{transaction, username, message}); err != nil {
		return err
	}
	target, _ := url.Parse(callback)
	c.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self' "+target.Scheme+"://"+target.Host+"; frame-ancestors 'none'; base-uri 'none'")
	c.Set("X-Content-Type-Options", "nosniff")
	c.Set("Referrer-Policy", "same-origin")
	return c.Type("html").Status(status).Send(html.Bytes())
}

func (s *Server) loginForm(key string) (browserTransaction, bool) {
	entry, ok := s.transactions[key]
	return entry, ok && entry.session == "" && entry.previousSession == "" && s.config.Now().Before(entry.expires)
}

func (s *Server) browserLogin(c *fiber.Ctx) error {
	if c.Get("Origin") != "https://"+c.Get("Host") || strings.Split(c.Get("Content-Type"), ";")[0] != "application/x-www-form-urlencoded" || len(c.Body()) > 16384 || s.config.Accounts == nil {
		return accountError(c, 403, "Request rejected")
	}
	form := c.Request().PostArgs()
	key := string(form.Peek("transaction"))
	s.config.Auth.Lock()
	entry, ok := s.loginForm(key)
	if !ok {
		s.config.Auth.Unlock()
		return accountError(c, 400, "Sign-in expired. Return to the game and try again")
	}
	if string(form.Peek("action")) == "cancel" {
		defer s.config.Auth.Unlock()
		delete(s.transactions, key)
		return navigateCallback(c, entry.authorization, "error", "access_denied")
	}
	// A form opened before another tab signed in joins that browser session.
	if session, err := s.config.Accounts.Authenticate(c.Cookies(sessionCookie), s.config.Now()); err == nil {
		defer s.config.Auth.Unlock()
		delete(s.transactions, key)
		return s.issueCode(c, entry.authorization, session.ID)
	}
	s.config.Auth.Unlock()

	username, password := string(form.Peek("username")), string(form.Peek("password"))
	if len(username) > 24 {
		username = ""
	}
	if !s.allowLogin(c.IP(), username) {
		c.Set("Retry-After", "900")
		return renderSignIn(c, 429, entry.Callback, key, username, "Too many login attempts. Try again in 15 minutes")
	}
	select {
	case s.accountAdmission.hashing <- struct{}{}:
		defer func() { <-s.accountAdmission.hashing }()
	default:
		return renderSignIn(c, 429, entry.Callback, key, username, "Login busy. Try again shortly")
	}
	login, err := s.config.Accounts.VerifyLogin(username, password)
	if err != nil {
		return renderSignIn(c, 401, entry.Callback, key, username, accounts.ErrCredentials.Error())
	}

	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	if _, ok := s.loginForm(key); !ok {
		return accountError(c, 400, "Sign-in expired. Return to the game and try again")
	}
	session, token, err := s.config.Accounts.StartBrowserSession(login, s.config.Now())
	if err != nil {
		return renderSignIn(c, 401, entry.Callback, key, username, accounts.ErrCredentials.Error())
	}
	s.clearLoginAttempts(username)
	delete(s.transactions, key)
	setBrowserCookie(c, token)
	return s.issueCode(c, entry.authorization, session.ID)
}

func (s *Server) continuePassword(c *fiber.Ctx) error {
	key := strings.Clone(c.Query("transaction"))
	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	entry, ok := s.transactions[key]
	now := s.config.Now()
	cookie := accounts.TokenID(c.Cookies(sessionCookie))
	if !ok || entry.previousSession == "" || !now.Before(entry.expires) || (cookie != entry.previousSession && cookie != entry.session) {
		return accountError(c, 400, "Password sign-in expired. Return to the game and try again")
	}
	if entry.passwordChange != nil {
		next, token, err := s.config.Accounts.ApplyPasswordChange(*entry.passwordChange, now)
		if errors.Is(err, accounts.ErrSession) {
			delete(s.transactions, key)
			return navigateCallback(c, entry.authorization, "error", "login_required")
		}
		if err != nil {
			return accountError(c, 503, "Unable to change password. Try again")
		}
		s.config.RotateSession(entry.previousSession, next)
		entry.passwordChange = nil
		entry.session = next.ID
		entry.newCookie = token
		s.transactions[key] = entry
	} else if _, err := s.config.Accounts.Session(entry.session, now); err != nil {
		delete(s.transactions, key)
		return navigateCallback(c, entry.authorization, "error", "login_required")
	}

	setBrowserCookie(c, entry.newCookie)
	return s.issueCode(c, entry.authorization, entry.session)
}

func (s *Server) exchange(c *fiber.Ctx) error {
	if !s.accountMutation(c) || s.config.Accounts == nil {
		return accountError(c, 403, "Request rejected")
	}
	var request struct{ Code, Callback, Verifier string }
	if len(c.Body()) > 8192 || json.Unmarshal(c.Body(), &request) != nil || !pkceVerifier.MatchString(request.Verifier) {
		return accountError(c, 400, "Invalid authorization exchange")
	}
	digest := sha256.Sum256([]byte(request.Verifier))
	challenge := base64.RawURLEncoding.EncodeToString(digest[:])
	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	entry, ok := s.transactions[request.Code]
	if !ok || entry.session == "" || entry.newCookie != "" || entry.Callback != request.Callback || s.config.Frontends[s.requestOrigin(c)] != request.Callback || !s.config.Now().Before(entry.expires) || subtle.ConstantTimeCompare([]byte(entry.Challenge), []byte(challenge)) != 1 {
		return accountError(c, 400, "Invalid authorization exchange")
	}
	delete(s.transactions, request.Code)
	grant, err := s.config.Accounts.IssueBrowserGrant(entry.session, s.requestOrigin(c), s.config.Now(), s.config.AccessTokenLifetime)
	if err == nil {
		s.multiplayer.RefreshSession(grant.Session.ID, grant.Session.Expires)
	}
	return grantResponse(c, grant, err)
}

func (s *Server) refresh(c *fiber.Ctx) error {
	if !s.accountMutation(c) || s.config.Accounts == nil {
		return accountError(c, 403, "Request rejected")
	}
	var request struct{ RefreshToken string }
	if len(c.Body()) > 8192 || json.Unmarshal(c.Body(), &request) != nil {
		return accountError(c, 400, "Invalid grant renewal")
	}
	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	grant, err := s.config.Accounts.RotateBrowserGrant(request.RefreshToken, s.requestOrigin(c), s.config.Now(), s.config.AccessTokenLifetime)
	return grantResponse(c, grant, err)
}

func grantResponse(c *fiber.Ctx, grant accounts.BrowserGrant, err error) error {
	if errors.Is(err, accounts.ErrSession) {
		return accountError(c, 401, accounts.ErrSession.Error())
	}
	if err != nil {
		return accountError(c, 503, "Unable to sign in. Try again")
	}
	return c.JSON(grant)
}

func (s *Server) activity(c *fiber.Ctx) error {
	if !s.accountMutation(c) {
		return accountError(c, 403, "Request rejected")
	}
	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	session, err := s.account(c)
	if err != nil {
		return accountError(c, 401, accounts.ErrSession.Error())
	}
	session.Expires, err = s.config.Accounts.RecordActivity(session.ID, s.config.Now())
	if err != nil {
		return accountError(c, 503, "Unable to record activity. Try again")
	}
	s.multiplayer.RefreshSession(session.ID, session.Expires)
	return c.JSON(session)
}
