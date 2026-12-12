import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CountBadge, Toast } from "./feedback";

describe("Toast", () => {
  test("a confirmation is a polite status message", () => {
    render(<Toast message="Task saved" onDismiss={() => {}} />);

    expect(screen.getByRole("status")).toHaveTextContent("Task saved");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("an error is announced right away as an alert", () => {
    render(<Toast message="Couldn't save" error onDismiss={() => {}} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save");
  });

  test("can be dismissed", async () => {
    const onDismiss = mock(() => {});
    render(<Toast message="Task saved" onDismiss={onDismiss} />);

    await userEvent.click(
      screen.getByRole("button", { name: "Dismiss message" }),
    );

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("CountBadge", () => {
  test("shows the count and explains it on hover", () => {
    render(<CountBadge count={3} label="open requests" />);

    expect(screen.getByTitle("3 open requests")).toHaveTextContent("3");
  });

  test("shows nothing when there's nothing to count", () => {
    const { container } = render(
      <CountBadge count={0} label="open requests" />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
