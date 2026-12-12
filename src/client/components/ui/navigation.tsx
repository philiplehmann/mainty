import { createLink } from "@tanstack/react-router";
import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "./cx";

type AnchorProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  ref?: Ref<HTMLAnchorElement>;
};

// Router links mark the current page with `data-status="active"`, which the
// styles below use. `createLink` turns each styled anchor into a typed link.

function TextAnchor({ className, ...props }: AnchorProps) {
  return (
    <a
      {...props}
      className={cx(
        "inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline",
        className,
      )}
    />
  );
}

function TabAnchor({ className, ...props }: AnchorProps) {
  return (
    <a
      {...props}
      className={cx(
        "-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-1 pb-3 text-sm font-semibold text-stone-500 hover:text-slate-800 data-[status=active]:border-emerald-700 data-[status=active]:text-slate-900",
        className,
      )}
    />
  );
}

function CardAnchor({ className, ...props }: AnchorProps) {
  return (
    <a
      {...props}
      className={cx(
        "flex h-full items-start gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm transition hover:border-emerald-300 hover:shadow",
        className,
      )}
    />
  );
}

function NavAnchor({ className, ...props }: AnchorProps) {
  return (
    <a
      {...props}
      className={cx(
        "flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-xs font-semibold text-emerald-100/70 transition hover:bg-white/[.06] hover:text-white data-[status=active]:bg-emerald-800 data-[status=active]:text-white data-[status=active]:shadow-sm",
        className,
      )}
    />
  );
}

/** A link to another site, e.g. an issue in GitHub or Jira; opens in a new tab. */
export function ExternalLink({
  href,
  children,
  label,
  testId,
}: {
  href: string;
  children: ReactNode;
  /** Accessible name when the text alone is ambiguous. */
  label?: string;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <TextAnchor
      href={href}
      data-testid={testId}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
    >
      {children}
      <span aria-hidden>↗</span>
    </TextAnchor>
  );
}

/** An inline link, e.g. "Manage teams →". */
export const TextLink = createLink(TextAnchor);

/** A tab in a page's section navigation. */
export const TabLink = createLink(TabAnchor);

/** A whole card that opens a record. */
export const CardLink = createLink(CardAnchor);

/** An entry in the sidebar. */
export const NavItem = createLink(NavAnchor);

export function Tabs({
  label,
  children,
  testId,
}: {
  label: string;
  children: ReactNode;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <nav
      aria-label={label}
      data-testid={testId}
      className="mb-6 flex gap-6 overflow-x-auto border-b border-stone-200"
    >
      {children}
    </nav>
  );
}

/** "Members / Ada" above a page title. */
export function Breadcrumbs({ children }: { children: ReactNode }) {
  return (
    <nav
      aria-label="Breadcrumb"
      data-testid="breadcrumbs"
      className="mb-4 flex items-center gap-1.5 text-xs text-stone-500 [&>*+*]:before:mr-1.5 [&>*+*]:before:content-['/']"
    >
      {children}
    </nav>
  );
}

/** Buttons that filter a list, e.g. by status; one is selected. */
export function FilterTabs<T extends string>({
  label,
  options,
  value,
  onChange,
  testId,
}: {
  label: string;
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
  /** The list's `data-testid`; each tab gets `<testId>-<value>`. */
  testId?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      data-testid={testId}
      className="flex flex-wrap gap-1"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          data-testid={testId && `${testId}-${option.value}`}
          aria-selected={value === option.value}
          onClick={() => onChange(option.value)}
          className={cx(
            "rounded-lg px-3 py-1.5 text-xs font-semibold",
            value === option.value
              ? "bg-emerald-800 text-white"
              : "text-stone-600 hover:bg-stone-50",
          )}
        >
          {option.label}
          {option.count !== undefined && ` (${option.count})`}
        </button>
      ))}
    </div>
  );
}
