package accounthttp

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"testing"
	"time"

	fiber "github.com/gofiber/fiber/v2"
	"github.com/shivang991/DashDevil2D/apps/server/accounts"
)

func TestAdminAnalyticsAccess(t *testing.T) {
	db, err := accounts.Open(filepath.Join(t.TempDir(), "auth.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	app := fiber.New()
	Register(app, Config{Accounts: db, Now: time.Now, Auth: new(sync.Mutex)}, nil)
	if err := db.BootstrapTemporaryPassword("Operator", "temporary"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.CreateManaged("Player", "regular"); err != nil {
		t.Fatal(err)
	}
	temporary, token, err := db.Login("Operator", "temporary", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	_, player, err := db.Login("Player", "regular", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	request := func(cookie, path string, want int) {
		t.Helper()
		req := httptest.NewRequest("GET", "/api/account/admin/analytics/"+path, nil)
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: cookie})
		resp, err := app.Test(req, -1)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want {
			t.Fatalf("%s: want %d, got %d", path, want, resp.StatusCode)
		}
		if want == 200 {
			var data map[string]any
			if err := json.NewDecoder(resp.Body).Decode(&data); err != nil || data == nil || resp.Header.Get("Cache-Control") != "no-store" {
				t.Fatalf("invalid dashboard response %v %v", data, err)
			}
		}
	}
	for _, path := range []string{"overview", "engagement", "health", "players", "social", "players/2"} {
		request("", path, 401)
		request(token, path, 403)
		request(player, path, 403)
	}
	_, admin, err := db.ChangeTemporaryPassword(temporary.ID, "newpassword", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"overview", "engagement", "health", "players", "social", "players/2"} {
		request(admin, path+"?range=today&zone=Asia%2FKolkata&mode=all&opponent=bots&admins=true&rank=duration&page=1", 200)
	}
	for _, path := range []string{"overview?range=bad", "engagement?zone=Nowhere", "health?mode=long-drive", "players?rank=time", "social?admins=no", "players/2?page=0", "players/x", "overview?range=custom&from=2026-01-02&to=2026-01-01", "players?opponent=bad"} {
		request(admin, path, 400)
	}
	request(admin, "players/1", 404)
	request(admin, "players/777", 404)
}
