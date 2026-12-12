import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchCalendarLink, rotateCalendarLink } from "../lib/api";
import { useOrg } from "../org/context";
import {
  Button,
  EmptyState,
  FormActions,
  FormGrid,
  Hint,
  Input,
  Panel,
} from "./ui";

/** The viewer's private calendar subscription link. */
export function CalendarLinkPanel() {
  const { org, notify } = useOrg();
  const onNotice = (message: string) => notify(message);
  const onError = (message: string) => notify(message, true);
  const queryClient = useQueryClient();
  const linkQuery = useQuery({
    queryKey: ["calendar-link", org],
    queryFn: () => fetchCalendarLink(org),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const rotate = useMutation({
    mutationFn: () => rotateCalendarLink(org),
    onSuccess: (result) => {
      queryClient.setQueryData(["calendar-link", org], result);
      onNotice("New calendar link created. The old link no longer works.");
    },
    onError: (error) =>
      onError(
        error instanceof Error ? error.message : "Could not reset the link.",
      ),
  });
  const url = linkQuery.data?.url;
  return (
    <Panel
      title="My calendar"
      subtitle="Subscribe in Outlook, Google or Apple Calendar to see your maintenance tasks, your absences, and the absences of people in your teams that share them."
    >
      {linkQuery.isError ? (
        <EmptyState>The calendar link could not be loaded.</EmptyState>
      ) : (
        <FormGrid>
          <Input
            readOnly
            aria-label="Calendar subscription URL"
            data-testid="calendar-link-url"
            value={url ?? "Loading…"}
            onFocus={(event) => event.currentTarget.select()}
            className="bg-stone-50 font-mono text-xs"
          />
          <FormActions divider={false}>
            <Button
              disabled={!url || rotate.isPending}
              data-testid="calendar-link-reset"
              onClick={() => {
                if (
                  !window.confirm(
                    "Create a new link? Calendars subscribed to the current link will stop updating.",
                  )
                )
                  return;
                rotate.mutate();
              }}
            >
              Reset link
            </Button>
            <Button
              variant="primary"
              disabled={!url}
              onClick={() => {
                if (!url) return;
                navigator.clipboard.writeText(url).then(
                  () => onNotice("Calendar link copied."),
                  () => onError("Copy failed; select the link and copy it."),
                );
              }}
            >
              Copy link
            </Button>
          </FormActions>
          <Hint>
            Keep this link private: anyone who has it can read your calendar. It
            covers the past 4 weeks and the next 26 weeks.
          </Hint>
        </FormGrid>
      )}
    </Panel>
  );
}
