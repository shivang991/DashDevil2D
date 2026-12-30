import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openAnalytics } from "./analytics-helpers";

async function downloadCsv(page: Page) {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await pending;
  return readFile(await file.path(), "utf8");
}

test("leaderboard download keeps all ranked rows and escapes spreadsheet input", async ({
  page,
}) => {
  await openAnalytics(page);
  await page.route("**/api/account/admin/analytics/players**", (route) =>
    route.fulfill({
      json: {
        view: "players",
        rank: "races",
        zone: "UTC",
        group: "day",
        players: Array.from({ length: 55 }, (_, i) => ({
          id: i + 1,
          name: i === 0 ? ' =1,"x"\nline' : "Driver" + i,
          races: 55 - i,
          wins: 0,
          losses: 0,
          ties: 0,
          winRate: null,
          duration: null,
        })),
      },
    }),
  );
  await page.getByRole("button", { name: "Players", exact: true }).click();
  const csv = await downloadCsv(page);
  expect(csv).toContain("Rank,Player,Races,Wins,Losses,Ties,Win rate,Seconds\r\n");
  expect(csv).toContain('1,"\' =1,""x""\nline",55,0,0,0,,');
  expect(csv).toContain("55,Driver54,1,0,0,0,,");
});

test("Overview exports displayed totals and comparison values", async ({ page }) => {
  await openAnalytics(page);
  const csv = await downloadCsv(page);
  expect(csv).toContain("Metric,Current,Previous\r\n");
  expect(csv).toContain("Active racers,20,10\r\n");
  expect(csv).toContain("Accounts seen (24h),4,\r\n");
});

test("filtered social chart downloads respect local grouping and exclude text", async ({
  page,
}) => {
  await openAnalytics(page);
  await page.route("**/api/account/admin/analytics/social**", (route) =>
    route.fulfill({
      json: {
        view: "social",
        group: "hour",
        zone: "America/New_York",
        messages: 7,
        senders: 2,
        challenges: 3,
        acceptance: 1,
        series: [
          {
            at: Date.UTC(2026, 0, 2, 2),
            messages: 7,
            senders: 2,
            challenges: 3,
            acceptance: 1,
            text: "sensitive",
          },
        ],
      },
    }),
  );
  await page.getByRole("button", { name: "Social", exact: true }).click();
  const csv = await downloadCsv(page);
  expect(csv).toContain(
    "hour (America/New_York),Messages,Unique senders,Challenges,Acceptance rate",
  );
  expect(csv).toContain("2026-01-01 21:00 GMT-05:00,7,2,3,1");
  expect(csv).not.toContain("sensitive");
});

test("empty leaderboard still downloads column headers", async ({ page }) => {
  await openAnalytics(page);
  await page.route("**/api/account/admin/analytics/players**", (route) =>
    route.fulfill({
      json: { view: "players", rank: "wins", zone: "UTC", group: "day", players: [] },
    }),
  );
  await page.getByRole("button", { name: "Players", exact: true }).click();
  expect(await downloadCsv(page)).toBe("Rank,Player,Races,Wins,Losses,Ties,Win rate,Seconds\r\n");
});

test("health export follows the selected mode", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("combobox", { name: "Mode", exact: true }).selectOption("road-rage");
  await page.route("**/api/account/admin/analytics/health**", (route) => {
    const normal = new URL(route.request().url()).searchParams.get("mode") === "road-rage" ? 5 : 8;
    const totals = { normal, forfeits: 1, abandoned: 4, pending: 2, completion: 0.5 };
    return route.fulfill({
      json: {
        view: "health",
        zone: "UTC",
        group: "day",
        ...totals,
        reasons: { Finish: normal },
        series: [{ at: Date.UTC(2026, 5, 12), ...totals }],
      },
    });
  });
  await page.getByRole("button", { name: "Game health" }).click();
  expect(await downloadCsv(page)).toContain("2026-06-12,5,1,4,2,0.5");
});

test("engagement download includes buckets, retention, splits and heatmap", async ({ page }) => {
  await openAnalytics(page);
  await page.route("**/api/account/admin/analytics/engagement**", (route) =>
    route.fulfill({
      json: {
        view: "engagement",
        zone: "UTC",
        group: "week",
        series: [
          {
            at: Date.UTC(2026, 5, 8),
            active: 1,
            races: 3,
            newRacers: 1,
            returning: 0,
            registrations: 1,
            guestRaces: 1,
            perRacer: 2,
          },
        ],
        modes: { "drag-race": 2, "road-rage": 1 },
        pvp: 1,
        bots: 2,
        botWinRate: 0.5,
        guests: {
          races: 1,
          completed: 1,
          forfeits: 0,
          disconnects: 0,
          winRate: 1,
          averageDuration: 12,
          modes: { "drag-race": 1, "road-rage": 0 },
        },
        retention: [{ day: 1, eligible: 1, returned: 0 }],
        heatmap: [{ weekday: 1, hour: 14, races: 3 }],
      },
    }),
  );
  await page.getByRole("button", { name: "Engagement", exact: true }).click();
  const csv = await downloadCsv(page);
  expect(csv).toContain("2026-06-08,Races,3");
  expect(csv).toContain("Guests,Completed,1");
  expect(csv).toContain("D1,Eligible,1");
  expect(csv).toContain("Mode,Drag Race,2");
  expect(csv).toContain("Monday 14:00,Races,3");
});

test("player download contains the full activity timeline", async ({ page }) => {
  const racer = {
    id: 17,
    name: "A_Racer",
    races: 2,
    wins: 1,
    losses: 0,
    ties: 1,
    winRate: 0.5,
    duration: 70,
  };
  const base = { zone: "UTC", group: "month" };
  await openAnalytics(page);
  await page.route("**/api/account/admin/analytics/players?**", (route) =>
    route.fulfill({ json: { ...base, view: "players", rank: "races", players: [racer] } }),
  );
  await page.route("**/api/account/admin/analytics/players/17?**", (route) =>
    route.fulfill({
      json: {
        ...base,
        ...racer,
        view: "player",
        createdAt: null,
        lastSeen: null,
        forfeits: 0,
        series: [{ at: Date.UTC(2026, 1, 1), races: 2 }],
        modes: { "drag-race": 2, "road-rage": 0 },
        pvp: racer,
        bots: { races: 0, wins: 0, losses: 0, ties: 0, winRate: null },
        opponents: [],
        page: 1,
        total: 0,
        history: [],
      },
    }),
  );
  await page.getByRole("button", { name: "Players", exact: true }).click();
  await page.getByRole("button", { name: "A_Racer" }).click();
  const csv = await downloadCsv(page);
  expect(csv).toContain("2026-02-01,A_Racer,2");
  expect(csv).toContain("Drag Race,A_Racer,2");
  expect(csv).toContain("Road Rage,A_Racer,0");
});
