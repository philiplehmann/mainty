import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

const variants: Record<ButtonVariant, string> = {
  primary:
    "border-emerald-800 bg-emerald-800 text-white enabled:hover:bg-emerald-900",
  secondary:
    "border-stone-200 bg-white text-stone-600 enabled:hover:border-emerald-200 enabled:hover:bg-emerald-50/40",
  danger:
    "border-red-200 bg-white text-red-700 enabled:hover:border-red-300 enabled:hover:bg-red-50",
  ghost:
    "border-transparent bg-transparent text-stone-600 enabled:hover:bg-stone-100",
};

const sizes = {
  sm: "min-h-7 gap-1.5 px-2.5 text-[11px]",
  md: "min-h-9 gap-2 px-3.5 text-xs",
  lg: "min-h-11 gap-2 px-4 text-sm",
};

/** Classes for anything that should look like a button, e.g. a link. */
function buttonClass(
  variant: ButtonVariant = "secondary",
  size: keyof typeof sizes = "md",
): string {
  return cx(
    "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg border font-bold transition disabled:cursor-not-allowed disabled:opacity-60",
    variants[variant],
    sizes[size],
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  type = "button",
  children,
  className,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  variant?: ButtonVariant;
  size?: keyof typeof sizes;
  /** Shown before the label. */
  icon?: IconName;
  type?: "button" | "submit";
  children: ReactNode;
}) {
  return (
    <button
      type={type}
      className={cx(buttonClass(variant, size), className)}
      {...props}
    >
      {icon && <Icon name={icon} size={size === "sm" ? 13 : 14} />}
      {children}
    </button>
  );
}

/** A square button with only an icon; `label` names it for assistive tech. */
export function IconButton({
  label,
  onClick,
  icon,
  danger = false,
  disabled,
  testId,
}: {
  label: string;
  onClick: () => void;
  icon: IconName;
  danger?: boolean;
  disabled?: boolean;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        "grid h-8 w-8 shrink-0 place-items-center rounded-lg border bg-white transition disabled:opacity-50",
        danger
          ? "border-red-100 text-red-500 hover:border-red-200 hover:bg-red-50"
          : "border-stone-200 text-stone-500 hover:border-emerald-200 hover:text-emerald-700",
      )}
    >
      <Icon name={icon} size={15} />
    </button>
  );
}

/** A row of buttons or icon buttons. */
export function ButtonGroup({
  children,
  align = "start",
}: {
  children: ReactNode;
  align?: "start" | "end";
}) {
  return (
    <div
      className={cx(
        "flex flex-wrap items-center gap-1.5",
        align === "end" && "justify-end",
      )}
    >
      {children}
    </div>
  );
}
