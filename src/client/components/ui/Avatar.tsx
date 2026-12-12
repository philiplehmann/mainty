import { type ReactNode, useState } from "react";
import { cx } from "./cx";

const avatarSizes = {
  sm: "h-7 w-7 rounded-full text-[9px]",
  md: "h-10 w-10 rounded-xl text-sm",
  lg: "h-14 w-14 rounded-2xl text-lg",
  xl: "h-24 w-24 rounded-3xl text-3xl",
};

const avatarTones = {
  green: "bg-emerald-100 text-emerald-800",
  amber: "bg-amber-100 text-amber-800",
  blue: "bg-blue-100 text-blue-800",
  muted: "bg-stone-200 text-stone-500",
};

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** An image over a fallback; the fallback stays if the image fails to load. */
function ImageOr({
  src,
  fit = "cover",
  children,
  testId,
}: {
  src: string | null;
  fit?: "cover" | "contain";
  children: ReactNode;
  testId?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <>
      {children}
      {src && failed !== src && (
        <img
          src={src}
          data-testid={testId}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
          className={cx(
            "absolute inset-0 h-full w-full bg-white",
            fit === "cover" ? "object-cover" : "object-contain p-0.5",
          )}
        />
      )}
    </>
  );
}

/** A person's photo, or their initials in a colored square or circle when there is none or it fails to load. */
export function Avatar({
  name,
  src,
  size = "md",
  tone = "green",
  className,
  testId,
}: {
  name: string;
  /** The photo; initials show while it loads and if it fails. */
  src?: string | null;
  size?: keyof typeof avatarSizes;
  tone?: keyof typeof avatarTones;
  className?: string;
  /** The photo's `data-testid` (only while a photo shows), for end-to-end tests. */
  testId?: string;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "relative grid shrink-0 place-items-center overflow-hidden font-bold",
        avatarSizes[size],
        avatarTones[tone],
        className,
      )}
    >
      <ImageOr src={src ?? null} testId={testId}>
        {initialsOf(name)}
      </ImageOr>
    </span>
  );
}

/** An organization's logo, or the fallback when it has none. */
export function Logo({
  src,
  className,
  children,
  testId,
}: {
  src: string | null;
  className?: string;
  /** Shown without a logo, e.g. an icon or initials. */
  children: ReactNode;
  /** The logo image's `data-testid` (only while a logo shows), for end-to-end tests. */
  testId?: string;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "relative grid shrink-0 place-items-center overflow-hidden",
        className,
      )}
    >
      <ImageOr src={src} fit="contain" testId={testId}>
        {children}
      </ImageOr>
    </span>
  );
}
