package transport_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"testing"

	appserver "github.com/shivang991/DashDevil2D/apps/server/server"
)

var loginFormTransaction = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

type testGrant struct {
	AccessToken, RefreshToken string
}

var testGrants sync.Map

func testAuthorization(c *http.Client) string {
	grant, ok := testGrants.Load(c)
	if !ok {
		return ""
	}
	return "Bearer " + grant.(testGrant).AccessToken
}

func rememberGrant(t *testing.T, c *http.Client, body map[string]any) {
	t.Helper()
	testGrants.Store(c, testGrant{AccessToken: body["accessToken"].(string), RefreshToken: body["refreshToken"].(string)})
	t.Cleanup(func() { testGrants.Delete(c) })
}

func navigate(t *testing.T, c *http.Client, target string) (*http.Response, []byte) {
	t.Helper()
	response, err := noRedirect(c).Get(target)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response, body
}

func submitSignIn(t *testing.T, s *appserver.Server, c *http.Client, a browserAuthorization, username, password string) (*http.Response, string) {
	t.Helper()
	query := a.values()
	query.Set("prompt", "login")
	page, _ := navigate(t, c, s.URL()+"/api/auth/authorize?"+query.Encode())
	location, err := url.Parse(page.Header.Get("Location"))
	if err != nil || page.StatusCode != http.StatusFound || location.IsAbs() || location.Host != "" || location.Path != "/login" || !loginFormTransaction.MatchString(location.Query().Get("transaction")) {
		t.Fatalf("unexpected login redirect: %d %v", page.StatusCode, location)
	}
	form := url.Values{"transaction": {location.Query().Get("transaction")}, "username": {username}, "password": {password}}
	req, _ := http.NewRequest("POST", s.URL()+"/api/auth/login", strings.NewReader(form.Encode()))
	req.Header.Set("Origin", s.URL())
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response, err := noRedirect(c).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	content, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response, string(content)
}

func callbackCode(t *testing.T, response *http.Response, a browserAuthorization) string {
	t.Helper()
	if response.StatusCode != http.StatusFound {
		t.Fatalf("authorization status %d", response.StatusCode)
	}
	location, err := response.Location()
	if err != nil || location.Query().Get("state") != a.state || location.Query().Get("code") == "" {
		t.Fatalf("authorization callback = %v, %v", location, err)
	}
	return location.Query().Get("code")
}

func grantRequest(t *testing.T, s *appserver.Server, c *http.Client, path, from string, data map[string]string) (int, map[string]any) {
	t.Helper()
	body, _ := json.Marshal(data)
	req, _ := http.NewRequest("POST", s.URL()+"/api/auth/"+path, strings.NewReader(string(body)))
	req.Header.Set("Origin", from)
	req.Header.Set("Authorization", testAuthorization(c))
	req.Header.Set("Content-Type", "application/json")
	// Frontend requests deliberately have no access to the backend cookie.
	response, err := (&http.Client{Transport: c.Transport, Timeout: c.Timeout}).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var value map[string]any
	if err := json.NewDecoder(response.Body).Decode(&value); err != nil {
		t.Fatal(err)
	}
	return response.StatusCode, value
}

func exchangeCode(t *testing.T, s *appserver.Server, c *http.Client, a browserAuthorization, code, from string) map[string]any {
	t.Helper()
	status, reply := grantRequest(t, s, c, "exchange", from, map[string]string{"code": code, "callback": a.callback, "verifier": a.verifier})
	if status != 200 {
		t.Fatalf("exchange: %d %v", status, reply)
	}
	rememberGrant(t, c, reply)
	return reply["session"].(map[string]any)
}

func browserRestore(t *testing.T, s *appserver.Server, c *http.Client, a browserAuthorization, from string) {
	t.Helper()
	query := a.values()
	query.Set("prompt", "none")
	response, _ := navigate(t, c, s.URL()+"/api/auth/authorize?"+query.Encode())
	exchangeCode(t, s, c, a, callbackCode(t, response, a), from)
}

func renewTestGrant(t *testing.T, s *appserver.Server, c *http.Client, from string) int {
	t.Helper()
	previous, ok := testGrants.Load(c)
	if !ok {
		t.Fatal("client has no grant")
	}
	status, reply := grantRequest(t, s, c, "refresh", from, map[string]string{"refreshToken": previous.(testGrant).RefreshToken})
	if status == 200 {
		rememberGrant(t, c, reply)
	}
	return status
}
