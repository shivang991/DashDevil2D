package accounthttp

import (
	"database/sql"
	"errors"
	"strconv"

	fiber "github.com/gofiber/fiber/v2"
	"github.com/shivang991/DashDevil2D/apps/server/accounts"
)

func (s *Server) analyticsRoutes() {
	const root = "/api/account/admin/analytics/"
	for _, view := range []string{"overview", "engagement", "health", "players", "social"} {
		s.app.Get(root+view, func(c *fiber.Ctx) error { return s.analytics(c, view) })
	}
	s.app.Get(root+"players/:id", func(c *fiber.Ctx) error { return s.analytics(c, "player") })
}

func (s *Server) analytics(c *fiber.Ctx, view string) error {
	c.Set("Cache-Control", "no-store")
	q := accounts.AnalyticsQuery{View: view, Range: c.Query("range", "7d"), TimeZone: c.Query("zone", "UTC"),
		From: c.Query("from"), To: c.Query("to"), Mode: c.Query("mode", "all"), Opponent: c.Query("opponent", "all"),
		Rank: c.Query("rank", "races")}
	admins := c.Query("admins", "false")
	if admins != "true" && admins != "false" {
		return accountError(c, 400, "Invalid admin filter")
	}
	q.IncludeAdmins = admins == "true"
	if view == "player" {
		id, e1 := strconv.ParseInt(c.Params("id"), 10, 64)
		page, e2 := strconv.Atoi(c.Query("page", "1"))
		if e1 != nil || e2 != nil || id < 1 || page < 1 || page > 1000000 {
			return accountError(c, 400, "Invalid player or page")
		}
		q.PlayerID = id
		q.Page = page
	}
	result, err := s.config.Accounts.Analytics(q, s.config.Now())
	switch {
	case errors.Is(err, accounts.ErrAnalyticsQuery):
		return accountError(c, 400, "Invalid analytics filters")
	case errors.Is(err, sql.ErrNoRows):
		return accountError(c, 404, "Player unavailable")
	case err != nil:
		return accountError(c, 503, "Unable to load analytics")
	default:
		return c.JSON(result)
	}
}
