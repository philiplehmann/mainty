import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { DISCARD_CHANGES_MESSAGE } from "../../lib/unsaved";
import { Modal } from "./Modal";

/** The Modal guards navigation, so it needs a router around it. */
function renderInRouter(page: () => ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({ component: page }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

async function renderDialog(onClose: () => void) {
  const router = renderInRouter(() => <EditDialog onClose={onClose} />);
  await screen.findByRole("dialog");
  return router;
}

function EditDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Edit task"
      eyebrow="Task"
      description="Change the task's name."
      onClose={onClose}
    >
      <label>
        Name
        <input defaultValue="Oil change" />
      </label>
    </Modal>
  );
}

/** A page with a button that opens the dialog. */
function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Edit
      </button>
      {open && <EditDialog onClose={() => setOpen(false)} />}
    </>
  );
}

afterEach(() => {
  mock.restore();
});

describe("Modal", () => {
  test("is a modal dialog named by its title, with focus inside", async () => {
    await renderDialog(() => {});

    const dialog = screen.getByRole("dialog", { name: "Edit task" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveFocus();
    expect(dialog).toHaveTextContent("Change the task's name.");
  });

  test("closes with the close button, Escape or a click outside", async () => {
    const onClose = mock(() => {});
    await renderDialog(onClose);

    await userEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("presentation"));

    expect(onClose).toHaveBeenCalledTimes(3);
  });

  test("a click inside doesn't close it", async () => {
    const onClose = mock(() => {});
    await renderDialog(onClose);

    await userEvent.click(screen.getByRole("textbox", { name: "Name" }));

    expect(onClose).not.toHaveBeenCalled();
  });

  test("asks before discarding edits, and stays open when told no", async () => {
    const confirm = spyOn(window, "confirm").mockReturnValue(false);
    const onClose = mock(() => {});
    await renderDialog(onClose);

    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "s");
    await userEvent.keyboard("{Escape}");

    expect(confirm).toHaveBeenCalledWith(DISCARD_CHANGES_MESSAGE);
    expect(onClose).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("doesn't ask when an edit was undone", async () => {
    const confirm = spyOn(window, "confirm");
    const onClose = mock(() => {});
    await renderDialog(onClose);

    const name = screen.getByRole("textbox", { name: "Name" });
    await userEvent.type(name, "s{Backspace}");
    await userEvent.keyboard("{Escape}");

    expect(confirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("asks before leaving the page while it has edits", async () => {
    const confirm = spyOn(window, "confirm").mockReturnValue(false);
    const router = await renderDialog(() => {});

    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "s");
    // A blocked navigation never settles, so don't wait for it.
    void router.navigate({ to: "/account" });

    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(DISCARD_CHANGES_MESSAGE),
    );
    expect(router.state.location.pathname).toBe("/");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  test("leaves the page without asking when nothing was edited", async () => {
    const confirm = spyOn(window, "confirm");
    const router = await renderDialog(() => {});

    await router.navigate({ to: "/account" });

    expect(confirm).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/account");
  });

  test("returns focus to the button that opened it", async () => {
    renderInRouter(Opener);

    const opener = await screen.findByRole("button", { name: "Edit" });
    await userEvent.click(opener);
    expect(screen.getByRole("dialog")).toHaveFocus();
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
