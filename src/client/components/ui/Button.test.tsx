import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, IconButton } from "./Button";

describe("Button", () => {
  test("is a plain button by default, so it never submits a form", async () => {
    const onSubmit = mock((event: SubmitEvent) => event.preventDefault());
    const onClick = mock(() => {});
    render(
      <form onSubmit={(event) => onSubmit(event.nativeEvent as SubmitEvent)}>
        <Button onClick={onClick}>Add task</Button>
      </form>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Add task" }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test("submits the form when asked to", async () => {
    const onSubmit = mock((event: SubmitEvent) => event.preventDefault());
    render(
      <form onSubmit={(event) => onSubmit(event.nativeEvent as SubmitEvent)}>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </form>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test("can be pressed with the keyboard", async () => {
    const onClick = mock(() => {});
    render(<Button onClick={onClick}>Export</Button>);

    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Export" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");

    expect(onClick).toHaveBeenCalledTimes(2);
  });

  test("ignores clicks while disabled", async () => {
    const onClick = mock(() => {});
    render(
      <Button disabled onClick={onClick}>
        Delete
      </Button>,
    );

    const button = screen.getByRole("button", { name: "Delete" });
    expect(button).toBeDisabled();
    await userEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  test("keeps the label as its name when it has an icon", () => {
    render(<Button icon="plus">New project</Button>);

    expect(
      screen.getByRole("button", { name: "New project" }),
    ).toBeInTheDocument();
  });
});

describe("IconButton", () => {
  test("is named by its label for assistive tech", async () => {
    const onClick = mock(() => {});
    render(<IconButton label="Remove person" icon="trash" onClick={onClick} />);

    const button = screen.getByRole("button", { name: "Remove person" });
    expect(button).toHaveAttribute("title", "Remove person");
    await userEvent.click(button);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("ignores clicks while disabled", async () => {
    const onClick = mock(() => {});
    render(
      <IconButton label="Remove" icon="trash" onClick={onClick} disabled />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(onClick).not.toHaveBeenCalled();
  });
});
