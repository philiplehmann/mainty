import { type ReactNode, useEffect, useState } from "react";
import { cx } from "./cx";

const avatarSizes = {
  sm: "h-7 w-7 rounded-full text-[9px]",
  md: "h-10 w-10 rounded-xl text-sm",
  lg: "h-14 w-14 rounded-2xl text-lg",
  xl: "h-24 w-24 rounded-3xl text-3xl",
};

/** Pixels requested from Gravatar: twice the displayed size, for sharp screens. */
const avatarPixels: Record<keyof typeof avatarSizes, number> = {
  sm: 56,
  md: 80,
  lg: 112,
  xl: 192,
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

const hashes = new Map<string, Promise<string | null>>();

/** Gravatar's SHA-256 of the trimmed, lowercased address; null without Web Crypto. */
function gravatarHash(email: string): Promise<string | null> {
  const normalized = email.trim().toLowerCase();
  let hash = hashes.get(normalized);
  if (!hash) {
    hash = globalThis.crypto?.subtle
      ? crypto.subtle
          .digest("SHA-256", new TextEncoder().encode(normalized))
          .then((digest) =>
            [...new Uint8Array(digest)]
              .map((byte) => byte.toString(16).padStart(2, "0"))
              .join(""),
          )
          .catch(() => null)
      : Promise.resolve(null);
    hashes.set(normalized, hash);
  }
  return hash;
}

/** The Gravatar URL for an email, or null; `d=404` lets people without one fall back to initials. */
function useGravatar(email: string | null | undefined, pixels: number) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!email) return;
    let current = true;
    void gravatarHash(email).then((hash) => {
      if (current && hash)
        setUrl(`https://gravatar.com/avatar/${hash}?s=${pixels}&d=404`);
    });
    return () => {
      current = false;
    };
  }, [email, pixels]);
  return url;
}

/** An image over a fallback; the fallback stays if the image fails to load. */
function ImageOr({
  src,
  fit = "cover",
  children,
}: {
  src: string | null;
  fit?: "cover" | "contain";
  children: ReactNode;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <>
      {children}
      {src && failed !== src && (
        <img
          src={src}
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

/**
 * A person's uploaded photo, else their Gravatar, else their initials in a
 * colored square or circle.
 */
export function Avatar({
  name,
  src,
  email,
  size = "md",
  tone = "green",
  className,
}: {
  name: string;
  /** The uploaded photo, which takes precedence over Gravatar. */
  src?: string | null;
  /** Looks up a Gravatar when there is no uploaded photo. */
  email?: string | null;
  size?: keyof typeof avatarSizes;
  tone?: keyof typeof avatarTones;
  className?: string;
}) {
  const gravatar = useGravatar(src ? null : email, avatarPixels[size]);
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
      <ImageOr src={src ?? gravatar}>{initialsOf(name)}</ImageOr>
    </span>
  );
}

/** An organization's logo, or the fallback when it has none. */
export function Logo({
  src,
  className,
  children,
}: {
  src: string | null;
  className?: string;
  /** Shown without a logo, e.g. an icon or initials. */
  children: ReactNode;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "relative grid shrink-0 place-items-center overflow-hidden",
        className,
      )}
    >
      <ImageOr src={src} fit="contain">
        {children}
      </ImageOr>
    </span>
  );
}
