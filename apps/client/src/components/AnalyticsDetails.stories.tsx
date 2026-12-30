import { adminShell, adminDirectory } from "@/lib/uiUtils";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { health, racer, rookie, player } from "../stories/analyticsDetailsFixtures";
import { Health, Players, Player, Social } from "./AnalyticsDetails";

const meta = {
  title: "Screens/Admin/Analytics details",
  decorators: [
    (Story) => (
      <main className={adminShell}>
        <div className={`${adminDirectory} pb-18 tabular-nums`}>
          <Story />
        </div>
      </main>
    ),
  ],
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const base = { zone: "UTC", group: "day" } as const;
export const GameHealth: Story = {
  render: () => <Health data={health} onDate={fn()} />,
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("table", { name: "End reasons" }),
    ).toHaveTextContent("Server restart");
  },
};
export const Rankings: Story = {
  render: () => (
    <Players
      data={{ ...base, view: "players", rank: "races", players: [racer, rookie] }}
      rank="races"
      onRank={fn()}
      onPlayer={fn()}
    />
  ),
};
export const NoQualifiers: Story = {
  render: () => (
    <Players
      data={{ ...base, view: "players", rank: "winRate", players: [] }}
      rank="winRate"
      onRank={fn()}
      onPlayer={fn()}
    />
  ),
};
export const RaceHistory: Story = {
  render: () => (
    <Player data={player} page={1} onPage={fn()} onDate={fn()} onMode={fn()} onBack={fn()} />
  ),
};
const counts = { messages: 121, senders: 23, challenges: 8, acceptance: 0.375 };
export const SocialActivity: Story = {
  render: () => (
    <Social
      data={{
        ...base,
        ...counts,
        view: "social",
        series: [{ ...counts, at: Date.UTC(2026, 9, 1) }],
      }}
      onDate={fn()}
    />
  ),
};
export const NoActivity: Story = {
  render: () => (
    <Social
      data={{
        ...base,
        view: "social",
        messages: 0,
        senders: 0,
        challenges: 0,
        acceptance: null,
        series: [],
      }}
      onDate={fn()}
    />
  ),
};
