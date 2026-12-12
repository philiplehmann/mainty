import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Popover } from "./Popover";

function Notifications() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Popover
        open={open}
        onOpenChange={setOpen}
        label="Notifications"
        trigger="🔔"
      >
        <button type="button">Mark all read</button>
      </Popover>
      <p>Elsewhere on the page</p>
    </>
  );
}

const trigger = () => screen.getByRole("button", { name: "Notifications" });
const panel = () => screen.queryByRole("region", { name: "Notifications" });

describe("Popover", () => {
  test("its button opens and closes the panel and says whether it's open", async () => {
    render(<Notifications />);
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(panel()).not.toBeInTheDocument();

    await userEvent.click(trigger());
    expect(trigger()).toHaveAttribute("aria-expanded", "true");
    expect(panel()).toBeInTheDocument();
    expect(trigger()).toHaveAttribute("aria-controls", panel()?.id);

    await userEvent.click(trigger());
    expect(panel()).not.toBeInTheDocument();
  });

  test("Escape closes it", async () => {
    render(<Notifications />);
    await userEvent.click(trigger());

    await userEvent.keyboard("{Escape}");

    expect(panel()).not.toBeInTheDocument();
  });

  test("a click outside closes it, a click inside doesn't", async () => {
    render(<Notifications />);
    await userEvent.click(trigger());

    await userEvent.click(
      screen.getByRole("button", { name: "Mark all read" }),
    );
    expect(panel()).toBeInTheDocument();

    await userEvent.click(screen.getByText("Elsewhere on the page"));
    expect(panel()).not.toBeInTheDocument();
  });
});
