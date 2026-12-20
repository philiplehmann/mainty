import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { MaintenanceState } from "../../shared/types";
import { PeoplePicker } from "./people-picker";

type Person = MaintenanceState["team"][number];

function person(id: string, name: string, active = true): Person {
  return {
    id,
    name,
    email: null,
    active,
    schedule: { rules: [], exceptions: [] },
    weeklyHours: null,
    vacationDays: null,
    holidayCalendarId: null,
  };
}

/** The picker with its own state, like a form would hold it. */
function Form({
  people,
  selected,
  kept,
  chosen,
}: {
  people: Person[];
  selected: string[];
  kept?: string[];
  chosen: { current: string[] };
}) {
  const [ids, setIds] = useState(selected);
  chosen.current = ids;
  return (
    <PeoplePicker
      people={people}
      selected={ids}
      onChange={setIds}
      kept={kept}
    />
  );
}

/** Renders the picker; the returned object holds the current choice. */
function renderPicker(
  people: Person[],
  { selected = [], kept }: { selected?: string[]; kept?: string[] } = {},
) {
  const chosen = { current: selected };
  render(
    <Form people={people} selected={selected} kept={kept} chosen={chosen} />,
  );
  return chosen;
}

const box = (name: string) => screen.getByRole("checkbox", { name });

describe("PeoplePicker", () => {
  test("asks for team members when there are none", () => {
    renderPicker([]);

    expect(screen.getByText("Add team members first.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  test("ticking and unticking a person chooses them", async () => {
    const chosen = renderPicker([person("a", "Anna"), person("b", "Ben")]);

    await userEvent.click(box("Anna"));
    await userEvent.click(box("Ben"));
    expect(chosen.current).toEqual(["a", "b"]);
    expect(box("Anna")).toBeChecked();

    await userEvent.click(box("Anna"));
    expect(chosen.current).toEqual(["b"]);
  });

  test("inactive people can't be added, unless they were already chosen", async () => {
    const chosen = renderPicker(
      [person("a", "Anna", false), person("b", "Ben", false)],
      { selected: ["b"], kept: ["b"] },
    );

    expect(box("Anna (inactive)")).toBeDisabled();
    // Unticking Ben by mistake can be undone.
    await userEvent.click(box("Ben (inactive)"));
    expect(chosen.current).toEqual([]);
    await userEvent.click(box("Ben (inactive)"));
    expect(chosen.current).toEqual(["b"]);
  });

  test("short lists have no filter", () => {
    renderPicker([person("a", "Anna")]);

    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  describe("with a long list", () => {
    const team = [
      ...Array.from({ length: 9 }, (_, i) => person(`p${i}`, `Person ${i}`)),
      person("m1", "Maria Muster"),
      person("m2", "Mario Rossi"),
      person("m3", "Marta Old", false),
    ];
    const filter = () =>
      screen.getByRole("searchbox", { name: "Find a person" });

    test("filters by name and says how many match", async () => {
      renderPicker(team);
      expect(screen.getByText("12 people")).toBeInTheDocument();

      await userEvent.type(filter(), "mar");

      expect(screen.getAllByRole("checkbox")).toHaveLength(3);
      expect(screen.getByText("3 of 12")).toBeInTheDocument();
    });

    test("says when nobody matches", async () => {
      renderPicker(team);

      await userEvent.type(filter(), "zz");

      expect(screen.getByText("Nobody matches “zz”.")).toBeInTheDocument();
    });

    test("Enter in the filter doesn't submit the form", async () => {
      let submitted = false;
      render(
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitted = true;
          }}
        >
          <PeoplePicker people={team} selected={[]} onChange={() => {}} />
        </form>,
      );

      await userEvent.type(filter(), "mar{Enter}");

      expect(submitted).toBe(false);
    });

    test("selects only the active people shown, and keeps hidden choices", async () => {
      const chosen = renderPicker(team, { selected: ["p0"] });

      await userEvent.type(filter(), "mar");
      await userEvent.click(
        screen.getByRole("button", { name: "Select shown" }),
      );

      expect(chosen.current).toEqual(["p0", "m1", "m2"]);

      await userEvent.click(
        screen.getByRole("button", { name: "Clear shown" }),
      );
      expect(chosen.current).toEqual(["p0"]);
    });

    test("Select all and Clear act on everyone without a filter", async () => {
      const chosen = renderPicker(team);

      await userEvent.click(screen.getByRole("button", { name: "Select all" }));
      expect(chosen.current).toHaveLength(11);
      expect(screen.getByRole("button", { name: "Select all" })).toBeDisabled();

      await userEvent.click(screen.getByRole("button", { name: "Clear" }));
      expect(chosen.current).toEqual([]);
      expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
    });
  });
});
