import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  Checkbox,
  ChipCheckbox,
  Field,
  FieldGroup,
  FieldWithAction,
  FormError,
  Input,
  ListFilter,
  matchesFilter,
  PrefixedInput,
  Radio,
} from "./form";

describe("Field", () => {
  test("labels its control and shows the hint", () => {
    render(
      <Field label="Task name" hint="Shown on the calendar.">
        <Input />
      </Field>,
    );

    // The hint sits inside the label, so it is read as part of the name.
    expect(screen.getByRole("textbox", { name: /^Task name/ })).toBeVisible();
    expect(screen.getByText("Shown on the calendar.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("shows an error as an alert in place of the hint", () => {
    render(
      <Field
        label="Task name"
        hint="Shown on the calendar."
        error="Enter a name."
        errorId="name-error"
      >
        <Input aria-invalid aria-describedby="name-error" />
      </Field>,
    );

    const input = screen.getByRole("textbox", { name: "Task name" });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name.");
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription("Enter a name.");
    expect(
      screen.queryByText("Shown on the calendar."),
    ).not.toBeInTheDocument();
  });
});

describe("FieldGroup", () => {
  test("names the group of controls by its legend", () => {
    render(
      <FieldGroup legend="Notify by">
        <Checkbox label="Email" />
        <Checkbox label="Push" />
      </FieldGroup>,
    );

    expect(screen.getByRole("group", { name: "Notify by" })).toContainElement(
      screen.getByRole("checkbox", { name: "Email" }),
    );
  });
});

describe("FieldWithAction", () => {
  test("labels the control and keeps the action next to it", async () => {
    const onRename = mock(() => {});
    render(
      <FieldWithAction
        label="Organization name"
        action={
          <button type="button" onClick={onRename}>
            Rename
          </button>
        }
      >
        <Input defaultValue="Facilities" />
      </FieldWithAction>,
    );

    expect(
      screen.getByRole("textbox", { name: "Organization name" }),
    ).toHaveValue("Facilities");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(onRename).toHaveBeenCalledTimes(1);
  });
});

describe("PrefixedInput", () => {
  test("the prefix is shown but not read as part of the value", async () => {
    render(<PrefixedInput prefix="/o/" aria-label="Web address" />);

    const input = screen.getByRole("textbox", { name: "Web address" });
    await userEvent.type(input, "facilities");

    expect(screen.getByText("/o/")).toHaveAttribute("aria-hidden", "true");
    expect(input).toHaveValue("facilities");
  });
});

describe("Checkbox", () => {
  test("is named by its label, with the hint as extra text", async () => {
    render(<Checkbox label="Active" hint="Inactive people aren't planned." />);

    const box = screen.getByRole("checkbox", { name: /^Active/ });
    expect(box).not.toBeChecked();
    await userEvent.click(screen.getByText("Active"));
    expect(box).toBeChecked();
  });

  test("a hidden checkbox stays in the form but isn't shown", () => {
    render(<Checkbox label="Archived" hidden defaultChecked />);

    const box = screen.getByRole("checkbox", { hidden: true });
    expect(box).toBeChecked();
    expect(box).not.toBeVisible();
  });
});

describe("ChipCheckbox", () => {
  test("toggles with a click or the space bar", async () => {
    render(<ChipCheckbox label="Mon" />);
    const box = screen.getByRole("checkbox", { name: "Mon" });

    await userEvent.click(screen.getByText("Mon"));
    expect(box).toBeChecked();

    box.focus();
    await userEvent.keyboard(" ");
    expect(box).not.toBeChecked();
  });
});

describe("Radio", () => {
  test("radios with one name allow one choice", async () => {
    render(
      <fieldset>
        <Radio name="period" label="Week" defaultChecked />
        <Radio name="period" label="Month" />
      </fieldset>,
    );

    await userEvent.click(screen.getByRole("radio", { name: "Month" }));

    expect(screen.getByRole("radio", { name: "Month" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Week" })).not.toBeChecked();
  });
});

describe("FormError", () => {
  test("is announced as an alert", () => {
    render(<FormError>Couldn't save the task.</FormError>);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't save the task.",
    );
  });
});

/** A filter in a form, holding what was typed. */
function Filter({ onSubmit }: { onSubmit: () => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <ListFilter
        label="Find a person"
        value={value}
        onChange={setValue}
        shown={value ? 2 : 40}
        total={40}
      />
    </form>
  );
}

describe("ListFilter", () => {
  test("says how many entries match what was typed", async () => {
    render(<Filter onSubmit={() => {}} />);
    expect(screen.getByText("40 people")).toBeInTheDocument();

    await userEvent.type(
      screen.getByRole("searchbox", { name: "Find a person" }),
      "an",
    );

    expect(screen.getByText("2 of 40")).toBeInTheDocument();
  });

  test("Enter doesn't submit the surrounding form", async () => {
    const onSubmit = mock(() => {});
    render(<Filter onSubmit={onSubmit} />);

    await userEvent.type(
      screen.getByRole("searchbox", { name: "Find a person" }),
      "an{Enter}",
    );

    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("matchesFilter", () => {
  test("ignores case and surrounding spaces", () => {
    expect(matchesFilter("Anna Keller", "  kell ")).toBe(true);
    expect(matchesFilter("Anna Keller", "ben")).toBe(false);
    expect(matchesFilter("Anna Keller", "")).toBe(true);
  });
});
