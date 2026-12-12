import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, mocked, userEvent, within } from "storybook/test";
import { accountAPI } from "@/transport/account";
import { account } from "@/stories/accountFixtures";
import { BrowserLoginScreen } from "./BrowserLoginScreen";

const meta = {
  title: "Screens/Login",
  component: BrowserLoginScreen,
  beforeEach() {
    mocked(accountAPI.changeTemporaryPassword).mockResolvedValue(undefined);
  },
} satisfies Meta<typeof BrowserLoginScreen>;
export default meta;
type Story = StoryObj<typeof meta>;
export const SignIn: Story = { args: { transaction: "storybook" } };
export const TemporaryPassword: Story = {
  args: { account: { ...account, mustChangePassword: true }, onLogout: fn(async () => {}) },
};
export const PasswordMismatch: Story = {
  ...TemporaryPassword,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByLabelText("New password"), "new-password");
    await userEvent.type(canvas.getByLabelText("Confirm new password"), "different-password");
    await userEvent.click(canvas.getByRole("button", { name: "Save password" }));
    await expect(canvas.getByRole("alert")).toHaveTextContent("Passwords do not match");
    await expect(canvas.getByLabelText("Confirm new password")).toBeInvalid();
    await expect(accountAPI.changeTemporaryPassword).not.toHaveBeenCalled();
  },
};
export const ChangeTemporaryPassword: Story = {
  ...TemporaryPassword,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByLabelText("New password"), "new-password");
    await userEvent.type(canvas.getByLabelText("Confirm new password"), "new-password");
    await userEvent.click(canvas.getByRole("button", { name: "Save password" }));
    await expect(accountAPI.changeTemporaryPassword).toHaveBeenCalledWith("new-password");
  },
};
