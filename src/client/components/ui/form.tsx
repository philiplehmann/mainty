import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { cx } from "./cx";

const control =
  "w-full min-w-0 rounded-lg border border-stone-200 bg-white text-sm font-normal text-slate-800 placeholder:text-stone-400 disabled:bg-stone-50 disabled:text-stone-500 aria-invalid:border-red-300 aria-invalid:bg-red-50/40";

/** Sizes for controls placed in a toolbar next to small text. */
const controlSizes = {
  xs: "h-7 rounded-md px-2 text-[10px]",
  sm: "h-9 px-2.5 text-xs",
  md: "h-10 px-3",
};

export function Input({
  size = "md",
  className,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
  size?: keyof typeof controlSizes;
}) {
  return (
    <input className={cx(control, controlSizes[size], className)} {...props} />
  );
}

export function Select({
  size = "md",
  className,
  children,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> & {
  size?: keyof typeof controlSizes;
}) {
  return (
    <select className={cx(control, controlSizes[size], className)} {...props}>
      {children}
    </select>
  );
}

export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea className={cx(control, "px-3 py-2", className)} {...props} />
  );
}

/** A file picker styled like the other controls. */
export function FileInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="file"
      className="text-xs text-stone-600 file:mr-3 file:rounded-md file:border file:border-stone-200 file:bg-white file:px-2.5 file:py-1.5 file:text-xs file:font-semibold"
      {...props}
    />
  );
}

/** A checkbox with its label to the right. */
export function Checkbox({
  label,
  hint,
  className,
  hidden = false,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "hidden"> & {
  label: ReactNode;
  hint?: ReactNode;
  /** Kept in the form but not shown, e.g. filtered out of a long list. */
  hidden?: boolean;
}) {
  return (
    <label
      style={hidden ? { display: "none" } : undefined}
      className={cx(
        "flex items-start gap-2 text-xs text-slate-700",
        props.disabled && "text-stone-400",
        className,
      )}
    >
      <input type="checkbox" className="mt-0.5 accent-emerald-700" {...props} />
      <span>
        {label}
        {hint && (
          <span className="block text-[11px] text-stone-400">{hint}</span>
        )}
      </span>
    </label>
  );
}

/** A labelled control. `wide` spans every column of its FormGrid. */
export function Field({
  children,
  label,
  hint,
  error,
  errorId,
  wide = false,
  testId,
}: {
  children: ReactNode;
  label: string;
  hint?: ReactNode;
  /** What's wrong with the value; shown instead of the hint. */
  error?: string;
  /** The error's element ID, for the control's `aria-describedby`. */
  errorId?: string;
  wide?: boolean;
  /** The field's `data-testid`; its error gets `<testId>-error`. */
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={cx("grid content-start gap-1.5", wide && "col-span-full")}
    >
      <label className="grid content-start gap-1.5 text-xs font-semibold text-stone-600">
        <span>{label}</span>
        {children}
        {hint && !error && (
          <span className="text-[11px] font-normal leading-5 text-stone-400">
            {hint}
          </span>
        )}
      </label>
      {error && (
        <span
          id={errorId}
          data-testid={testId && `${testId}-error`}
          role="alert"
          className="text-[11px] font-semibold leading-5 text-red-700"
        >
          {error}
        </span>
      )}
    </div>
  );
}

/** Like Field, for a group of controls that can't sit inside one label. */
export function FieldGroup({
  legend,
  hint,
  children,
  wide = false,
  boxed = false,
  testId,
}: {
  legend: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  /** Draws a border around the group, e.g. for one item of a repeated set. */
  boxed?: boolean;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <fieldset
      data-testid={testId}
      className={cx(
        "m-0 grid min-w-0 gap-1.5",
        wide && "col-span-full",
        boxed ? "gap-3 rounded-lg border border-stone-200 p-3" : "border-0 p-0",
      )}
    >
      <legend
        className={cx(
          "text-xs font-semibold text-stone-600",
          boxed ? "px-1 text-[11px] font-bold" : "mb-1.5",
        )}
      >
        {legend}
      </legend>
      {children}
      {hint && (
        <span className="text-[11px] leading-5 text-stone-400">{hint}</span>
      )}
    </fieldset>
  );
}

/** The grid every form uses: one or two columns, one column on phones. */
export function FormGrid({
  columns = 1,
  children,
  className,
}: {
  columns?: 1 | 2 | 3;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "form-grid grid gap-3",
        columns === 2 && "grid-cols-2",
        columns === 3 && "grid-cols-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The buttons at the end of a form, right-aligned below a divider. */
export function FormActions({
  children,
  divider = true,
}: {
  children: ReactNode;
  divider?: boolean;
}) {
  return (
    <div
      className={cx(
        "form-actions col-span-full flex flex-wrap justify-end gap-2",
        divider && "border-t border-stone-100 pt-3",
      )}
    >
      {children}
    </div>
  );
}

export function FormError({
  children,
  testId,
}: {
  children: ReactNode;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <p
      role="alert"
      data-testid={testId}
      className="col-span-full m-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800"
    >
      {children}
    </p>
  );
}

/** Small explanatory text under a form or section. */
export function Hint({
  children,
  className,
  testId,
}: {
  children: ReactNode;
  className?: string;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <p
      data-testid={testId}
      className={cx(
        "col-span-full m-0 text-[11px] leading-5 text-stone-500",
        className,
      )}
    >
      {children}
    </p>
  );
}

/** A scrollable box of checkboxes, e.g. to pick people. */
export function CheckboxList({ children }: { children: ReactNode }) {
  return (
    <div className="grid max-h-64 gap-1 overflow-y-auto rounded-lg border border-stone-200 bg-white p-2 sm:grid-cols-2 [&>label]:rounded-md [&>label]:px-2 [&>label]:py-1.5 [&>label:hover]:bg-stone-50">
      {children}
    </div>
  );
}

/** A single control with its button beside it, e.g. a name and "Rename". */
export function FieldWithAction({
  label,
  hint,
  action,
  children,
  testId,
}: {
  label: string;
  hint?: ReactNode;
  action: ReactNode;
  children: ReactNode;
  /** The field's `data-testid`; its hint gets `<testId>-hint`. */
  testId?: string;
}) {
  return (
    <div className="grid gap-1.5" data-testid={testId}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-48 flex-1 gap-1.5 text-xs font-semibold text-stone-600">
          <span>{label}</span>
          {children}
        </label>
        <div className="flex h-10 items-center">{action}</div>
      </div>
      {hint && (
        <span
          data-testid={testId && `${testId}-hint`}
          className="text-[11px] leading-5 text-stone-400"
        >
          {hint}
        </span>
      )}
    </div>
  );
}

/** A text input with fixed text in front, e.g. the "/o/" of a web address. */
export function PrefixedInput({
  prefix,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { prefix: string }) {
  return (
    <span className="flex h-10 min-w-0 items-center rounded-lg border border-stone-200 bg-white pl-3 text-sm focus-within:outline-2 focus-within:outline-emerald-600/25">
      <span aria-hidden className="text-stone-400">
        {prefix}
      </span>
      <input
        {...props}
        className="h-full min-w-0 flex-1 rounded-r-lg bg-transparent pr-3 outline-none"
      />
    </span>
  );
}

/** A value shown in place of a control that can't be changed here. */
export function StaticValue({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-10 items-center rounded-lg border border-stone-200 bg-stone-50 px-3 text-sm text-stone-600">
      {children}
    </div>
  );
}

/** A checkbox drawn as a toggle chip, e.g. one weekday of a schedule. */
export function ChipCheckbox({
  label,
  testId,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  label: string;
  /**
   * The visible chip's `data-testid`, for end-to-end tests: the checkbox
   * itself is visually hidden, so tests click and check the chip.
   */
  testId?: string;
}) {
  return (
    <label className="cursor-pointer" data-testid={testId}>
      <input type="checkbox" className="peer sr-only" {...props} />
      <span className="grid h-8 min-w-11 place-items-center rounded-lg border border-stone-200 bg-white px-2 text-xs font-medium text-stone-500 peer-checked:border-emerald-300 peer-checked:bg-emerald-50 peer-checked:text-emerald-800 peer-focus-visible:outline-2 peer-focus-visible:outline-emerald-600">
        {label}
      </span>
    </label>
  );
}

/** A radio button with its label to the right. */
export function Radio({
  label,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode }) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-stone-600">
      <input type="radio" className="accent-emerald-700" {...props} />
      {label}
    </label>
  );
}

/**
 * A search box above a long list of choices, e.g. 50 people. Shown only
 * when the list is long enough to need it.
 */
export function ListFilter({
  value,
  onChange,
  label,
  shown,
  total,
  actions,
  testId,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  shown: number;
  total: number;
  /** Buttons that act on the shown entries, e.g. "Select all". */
  actions?: ReactNode;
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="search"
        data-testid={testId}
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        // Enter filters; it must not submit the surrounding form.
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
        className={cx(control, controlSizes.sm, "min-w-40 flex-1")}
      />
      {actions}
      <span className="text-[11px] text-stone-500" aria-live="polite">
        {value ? `${shown} of ${total}` : `${total} people`}
      </span>
    </div>
  );
}

/** Whether a name matches what was typed into a ListFilter. */
export function matchesFilter(text: string, filter: string): boolean {
  return text.toLowerCase().includes(filter.trim().toLowerCase());
}
