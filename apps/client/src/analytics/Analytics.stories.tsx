import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, mocked, userEvent, within } from "storybook/test";
import { adminAPI } from "@/transport/account";
import { overview } from "@/stories/analyticsFixtures";
import "@/screens/AdminScreen.css";
import Analytics from "./Analytics";

const meta = {
  title: "Screens/Admin/Analytics",
  component: Analytics,
  args: { active: true },
  decorators: [
    (Story) => (
      <main className="admin-shell">
        <div className="admin-directory">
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
    mocked(adminAPI.analytics).mockResolvedValue({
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
