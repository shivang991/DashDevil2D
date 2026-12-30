import { adminShell, adminDirectory } from "@/lib/uiUtils";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, mocked, userEvent, within } from "storybook/test";
import { adminAPI } from "@/transport/account";
import { overview, engagement } from "@/stories/analyticsFixtures";
import Analytics from "./Analytics";

const meta = {
  title: "Screens/Admin/Analytics",
  component: Analytics,
  args: { active: true, onFailure: fn() },
  decorators: [
    (Story) => (
      <main className={adminShell}>
        <div className={adminDirectory}>
          <Story />
        </div>
      </main>
    ),
  ],
} satisfies Meta<typeof Analytics>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Overview: Story = {};
export const Loading: Story = {
  beforeEach() {
    mocked(adminAPI.analytics).mockImplementation(() => new Promise(() => {}));
  },
};
export const Error: Story = {
  beforeEach() {
    mocked(adminAPI.analytics).mockRejectedValue(new globalThis.Error("Unable to load analytics"));
  },
};
export const Empty: Story = {
  beforeEach() {
    mocked(adminAPI.analytics).mockImplementation(async (query) => {
      const base = { zone: "UTC", group: "day" as const, series: [] };
      switch (query.split("?")[0]) {
        case "engagement":
          return {
            ...engagement,
            series: [],
            heatmap: [],
            retention: engagement.retention.map(({ day }) => ({ day, eligible: 0, returned: 0 })),
            modes: { "drag-race": 0, "road-rage": 0 },
            pvp: 0,
            bots: 0,
            botWinRate: null,
            guests: {
              races: 0,
              completed: 0,
              forfeits: 0,
              disconnects: 0,
              winRate: null,
              averageDuration: null,
              modes: { "drag-race": 0, "road-rage": 0 },
            },
          };
        case "players":
          return { ...base, view: "players", rank: "races", players: [] };
        case "health":
          return {
            ...base,
            view: "health",
            normal: 0,
            abandoned: 0,
            forfeits: 0,
            pending: 0,
            completion: null,
            reasons: {},
          };
        case "social":
          return {
            ...base,
            view: "social",
            messages: 0,
            senders: 0,
            challenges: 0,
            acceptance: null,
          };
      }
      return {
        ...overview,
        current: {
          accounts: 0,
          active: 0,
          registrations: 0,
          races: 0,
          completion: null,
          averageDuration: null,
        },
        previous: null,
        seen: { day: 0, week: 0, month: 0 },
      };
    });
  },
};
export const Engagement: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Engagement" }));
    await expect(await canvas.findByText("Racer retention")).toBeVisible();
  },
};
