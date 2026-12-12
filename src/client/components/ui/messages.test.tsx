import { describe, expect, test } from "bun:test";
import { render, screen, within } from "@testing-library/react";
import { MessageBubble, MessageList } from "./messages";

describe("MessageList", () => {
  test("is a named list of messages with author and time", () => {
    render(
      <MessageList label="Conversation">
        <MessageBubble author="Anna Keller" at="2026-03-04T09:30:00Z">
          Can you check the receipt?
        </MessageBubble>
        <MessageBubble author="Ben Roth" at="2026-03-04T10:15:00Z" mine>
          Done, it's attached.
        </MessageBubble>
      </MessageList>,
    );

    const list = screen.getByRole("list", { name: "Conversation" });
    const [theirs, mine] = within(list).getAllByRole("listitem");
    expect(theirs).toHaveTextContent("Anna Keller");
    expect(theirs).toHaveTextContent("Can you check the receipt?");
    expect(theirs?.querySelector("time")).toHaveAttribute(
      "dateTime",
      "2026-03-04T09:30:00Z",
    );
    // The viewer's own messages are labelled "You", not with their name.
    expect(mine).toHaveTextContent("You");
    expect(mine).not.toHaveTextContent("Ben Roth");
  });
});
