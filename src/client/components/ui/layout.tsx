import type { AriaAttributes, ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";

/**
 * The top of every page: a small eyebrow, the title (the page's only h1),
 * a sentence about the page, and its main actions on the right.
 */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  leading,
  meta,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: ReactNode;
  /** Shown before the title, e.g. an avatar. */
  leading?: ReactNode;
  /** Badges or details under the title. */
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-center gap-4">
        {leading}
        <div className="min-w-0">
          {eyebrow && (
            <div className="mb-2 text-[10px] font-bold uppercase tracking-[.14em] text-emerald-700">
              {eyebrow}
            </div>
          )}
          <h1
            data-testid="page-title"
            className="m-0 text-3xl font-extrabold tracking-tight text-slate-800"
          >
            {title}
          </h1>
          {meta && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
              {meta}
            </div>
          )}
          {subtitle && (
            <p className="mb-0 mt-1 max-w-2xl text-sm leading-6 text-stone-500">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}

/** A titled white box; the main building block of every page. */
export function Panel({
  title,
  subtitle,
  actions,
  children,
  label,
  testId,
}: {
  title: string;
  subtitle?: ReactNode;
  /** Buttons in the panel header. */
  actions?: ReactNode;
  children: ReactNode;
  /** Accessible name when it should differ from the title. */
  label?: string;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <section
      aria-label={label ?? title}
      data-testid={testId}
      className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm"
    >
      <header className="flex items-start justify-between gap-3 border-b border-stone-100 px-4 py-4">
        <div className="min-w-0">
          <h2 className="m-0 text-sm font-bold text-slate-800">{title}</h2>
          {subtitle && (
            <p className="mb-0 mt-1 text-[11px] leading-5 text-stone-500">
              {subtitle}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
        )}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

const cardTones = {
  default: "border-stone-200 bg-white",
  attention: "border-amber-200 bg-white",
  muted: "border-stone-200 bg-stone-50/70",
  success: "border-emerald-100 bg-emerald-50/40",
};

/**
 * A white box for one record in a list (an absence, an expense, a team).
 * Use `as="article"` with `aria-label` for records.
 */
export function Card({
  as: Tag = "div",
  tone = "default",
  padding = "md",
  className,
  children,
  testId,
  ...aria
}: {
  as?: "div" | "article" | "section" | "li";
  tone?: keyof typeof cardTones;
  padding?: "sm" | "md";
  className?: string;
  children: ReactNode;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
} & AriaAttributes) {
  return (
    <Tag
      data-testid={testId}
      className={cx(
        "list-none rounded-xl border shadow-sm",
        cardTones[tone],
        padding === "sm" ? "p-3" : "p-4",
        className,
      )}
      {...aria}
    >
      {children}
    </Tag>
  );
}

/** A card's main line: title and badges on the left, actions on the right. */
export function CardHeader({
  title,
  badges,
  actions,
  children,
}: {
  title?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  /** Detail lines under the title. */
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-800">
          {title}
          {badges}
        </div>
        {children && (
          <div className="mt-1 grid gap-1 text-xs text-stone-500">
            {children}
          </div>
        )}
      </div>
      {actions && <div className="flex shrink-0 gap-1">{actions}</div>}
    </div>
  );
}

/** A row under a card's content, separated by a line, for its actions. */
export function CardFooter({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3">
      {children}
    </div>
  );
}

/**
 * The page body in two columns: the main content, and an aside with related
 * settings or summaries. Stacks on narrow screens.
 */
export function Columns({
  main,
  aside,
}: {
  main: ReactNode;
  aside: ReactNode;
}) {
  return (
    <div className="page-columns grid grid-cols-[minmax(0,1.15fr)_minmax(300px,.85fr)] items-start gap-4">
      <div className="grid min-w-0 gap-4">{main}</div>
      <div className="grid min-w-0 gap-4">{aside}</div>
    </div>
  );
}

/** Vertical spacing between blocks. */
export function Stack({
  gap = "md",
  children,
}: {
  gap?: "sm" | "md" | "lg";
  children: ReactNode;
}) {
  const gaps = { sm: "gap-2.5", md: "gap-4", lg: "gap-6" };
  return <div className={cx("grid min-w-0", gaps[gap])}>{children}</div>;
}

/** A heading inside a page or panel, with optional actions. */
export function SectionHeading({
  title,
  subtitle,
  actions,
  testId,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** The heading's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2
          data-testid={testId}
          className="m-0 text-base font-bold text-slate-800"
        >
          {title}
        </h2>
        {subtitle && (
          <p className="mb-0 mt-1 text-xs text-stone-500">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** A titled group of cards, e.g. "Current & upcoming". */
export function ListSection({
  title,
  label,
  children,
  as = "div",
  testId,
}: {
  title: string;
  /** Accessible name when it should differ from the title. */
  label?: string;
  children: ReactNode;
  as?: "div" | "ol" | "ul";
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  const List = as;
  return (
    <section aria-label={label ?? title} data-testid={testId}>
      <h2 className="mb-2 text-xs font-bold uppercase tracking-[.1em] text-stone-500">
        {title}
      </h2>
      <List className="m-0 grid gap-2.5 p-0">{children}</List>
    </section>
  );
}

/** A white bar above a list with filters on the left and right. */
export function Toolbar({
  children,
  end,
  inStack = false,
}: {
  children: ReactNode;
  end?: ReactNode;
  /** Inside a Stack, which already spaces it from what follows. */
  inStack?: boolean;
}) {
  return (
    <div
      className={cx(
        "toolbar flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-3",
        !inStack && "mb-4",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      {end && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-stone-500">
          {end}
        </div>
      )}
    </div>
  );
}

/** A small inline label for a toolbar control. */
export function ToolbarField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-stone-500">
      <span className="whitespace-nowrap">{label}</span>
      {children}
    </label>
  );
}

export function StatGrid({
  children,
  columns = 3,
}: {
  children: ReactNode;
  columns?: 3 | 4;
}) {
  return (
    <div
      className={cx(
        "mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2",
        columns === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4",
      )}
    >
      {children}
    </div>
  );
}

const statTones = {
  green: "bg-emerald-50 text-emerald-700",
  blue: "bg-blue-50 text-blue-700",
  amber: "bg-amber-50 text-amber-700",
  red: "bg-red-50 text-red-700",
  neutral: "bg-stone-100 text-stone-600",
};

/** A key number with a label, for the row of figures at the top of a page. */
export function Stat({
  icon,
  value,
  label,
  tone = "neutral",
  valueTone,
  testId,
}: {
  icon?: IconName;
  value: ReactNode;
  label: string;
  tone?: keyof typeof statTones;
  /** Colors the value, e.g. a negative balance. */
  valueTone?: "positive" | "negative";
  /** The figure's `data-testid`; its value gets `<testId>-value`. */
  testId?: string;
}) {
  return (
    <section
      aria-label={label}
      data-testid={testId}
      className="flex min-h-[74px] items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3"
    >
      {icon && (
        <div
          className={cx(
            "grid h-10 w-10 shrink-0 place-items-center rounded-xl",
            statTones[tone],
          )}
        >
          <Icon name={icon} size={19} />
        </div>
      )}
      <div className="min-w-0">
        <div
          data-testid={testId && `${testId}-value`}
          className={cx(
            "font-mono text-xl font-bold tracking-tight",
            valueTone === "positive"
              ? "text-emerald-700"
              : valueTone === "negative"
                ? "text-red-700"
                : "text-slate-800",
          )}
        >
          {value}
        </div>
        <div className="mt-0.5 text-[11px] text-stone-500">{label}</div>
      </div>
    </section>
  );
}

/** Label–value rows, e.g. a person's role and sign-in. */
export function DetailList({
  items,
}: {
  items: { label: string; value: ReactNode }[];
}) {
  return (
    <dl className="m-0 grid gap-3 text-xs text-slate-700">
      {items.map((item) => (
        <div
          key={item.label}
          className="flex items-center justify-between gap-3"
        >
          <dt className="font-semibold text-stone-600">{item.label}</dt>
          <dd className="m-0 flex items-center gap-2 text-right">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function EmptyState({
  children,
  testId,
}: {
  children: ReactNode;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="rounded-lg border border-dashed border-stone-200 px-4 py-6 text-center text-xs leading-5 text-stone-500"
    >
      {children}
    </div>
  );
}

/** Full-page loading or error text, before a page can render. */
export function PageMessage({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "error";
}) {
  return (
    <div
      className={cx(
        "p-8 text-sm",
        tone === "error" ? "text-red-700" : "text-stone-500",
      )}
    >
      {children}
    </div>
  );
}

/** A compact list of one-line items inside a panel. */
export function ItemList({
  children,
  label,
  testId,
}: {
  children: ReactNode;
  label?: string;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <ul
      aria-label={label}
      data-testid={testId}
      className="m-0 grid gap-1.5 p-0"
    >
      {children}
    </ul>
  );
}

/** One line in an ItemList: an optional icon, the text, and details on the right. */
export function Item({
  icon,
  children,
  meta,
  testId,
}: {
  icon?: IconName;
  children: ReactNode;
  meta?: ReactNode;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <li
      data-testid={testId}
      className="flex list-none flex-wrap items-center gap-2 rounded-lg border border-stone-100 bg-stone-50/60 px-3 py-2 text-xs text-slate-700"
    >
      {icon && <Icon name={icon} size={14} />}
      <span className="min-w-0 flex-1 basis-32 truncate font-semibold">
        {children}
      </span>
      {meta && (
        <span className="ml-auto max-w-full text-[11px] text-stone-500">
          {meta}
        </span>
      )}
    </li>
  );
}

/**
 * A page outside an organization (sign-in, choosing an organization, not
 * found): one centered card.
 */
export function CenteredCard({
  title,
  children,
  width = "sm",
}: {
  title: string;
  children: ReactNode;
  width?: "sm" | "md";
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-stone-50 p-6">
      <section
        className={cx(
          "w-full rounded-2xl border border-stone-200 bg-white p-7 shadow-sm",
          width === "sm" ? "max-w-sm" : "max-w-md",
        )}
      >
        <p className="m-0 text-[10px] font-bold uppercase tracking-[.14em] text-emerald-700">
          Maintenance planner
        </p>
        <h1
          data-testid="page-title"
          className="mb-0 mt-2 text-xl font-bold text-slate-800"
        >
          {title}
        </h1>
        <div className="mt-4 grid gap-4">{children}</div>
      </section>
    </main>
  );
}

/**
 * Cards side by side on wide screens, one per row on phones. Columns never
 * grow wider than the screen, however long their content.
 */
export function CardGrid({
  children,
  columns = 2,
  as: Tag = "div",
  label,
  testId,
}: {
  children: ReactNode;
  /** Columns on the widest screens. */
  columns?: 2 | 3;
  as?: "div" | "ul";
  label?: string;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <Tag
      aria-label={label}
      data-testid={testId}
      className={cx(
        "m-0 grid grid-cols-[minmax(0,1fr)] items-start gap-2.5 p-0 lg:grid-cols-2 [&>li]:min-w-0 [&>li]:list-none",
        columns === 3 && "xl:grid-cols-3",
      )}
    >
      {children}
    </Tag>
  );
}
