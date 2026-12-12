export type IconName =
  | "calendar"
  | "tasks"
  | "users"
  | "repeat"
  | "plus"
  | "left"
  | "right"
  | "up"
  | "down"
  | "check"
  | "edit"
  | "trash"
  | "close"
  | "menu"
  | "clock"
  | "spark"
  | "timer"
  | "receipt"
  | "history"
  | "team"
  | "away"
  | "settings"
  | "message"
  | "bell"
  | "link";

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 20 20",
    fill: "none",
    "aria-hidden": true as const,
  };
  switch (name) {
    case "up":
      return (
        <svg {...common}>
          <path
            d="M10 15V5M5.5 9.5 10 5l4.5 4.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "down":
      return (
        <svg {...common}>
          <path
            d="M10 5v10M5.5 10.5 10 15l4.5-4.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "team":
      return (
        <svg {...common}>
          <circle
            cx="10"
            cy="6"
            r="2.5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle
            cx="4.5"
            cy="9"
            r="2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle
            cx="15.5"
            cy="9"
            r="2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M6 16.5v-.8a4 4 0 0 1 8 0v.8M1.5 16v-.5A2.8 2.8 0 0 1 4.5 13M18.5 16v-.5a2.8 2.8 0 0 0-3-2.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "away":
      return (
        <svg {...common}>
          <path
            d="M3 16.5h14M5 16.5c0-4 2.2-7.5 5-7.5s5 3.5 5 7.5M10 9V3.5M10 3.5c2.5 0 4.5 1.3 5 3.5M10 3.5c-2.5 0-4.5 1.3-5 3.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "settings":
      return (
        <svg {...common}>
          <circle
            cx="10"
            cy="10"
            r="2.5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "message":
      return (
        <svg {...common}>
          <path
            d="M4 4.5h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8l-4 3v-3a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "calendar":
      return (
        <svg {...common}>
          <rect
            x="3"
            y="5"
            width="14"
            height="12"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M6.5 3v4M13.5 3v4M3 8.5h14"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "tasks":
      return (
        <svg {...common}>
          <rect
            x="4"
            y="4"
            width="12"
            height="13"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M7 4.5h6V3H7v1.5ZM7 9h6M7 12h6"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "users":
      return (
        <svg {...common}>
          <path
            d="M13.5 16v-1.2a2.8 2.8 0 0 0-2.8-2.8H5.8A2.8 2.8 0 0 0 3 14.8V16M8.2 9.2a3.1 3.1 0 1 0 0-6.2 3.1 3.1 0 0 0 0 6.2ZM17 16v-1.2a2.8 2.8 0 0 0-2-2.7M12.8 3.1a3.1 3.1 0 0 1 0 6"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "link":
      return (
        <svg {...common}>
          <path
            d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-1 1M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l1-1"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "repeat":
      return (
        <svg {...common}>
          <path
            d="M15.5 7A5.8 5.8 0 0 0 5.2 5.2L4 6.5M4 3.5v3h3M4.5 13a5.8 5.8 0 0 0 10.3 1.8l1.2-1.3m0 3v-3h-3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "plus":
      return (
        <svg {...common}>
          <path
            d="M10 4v12M4 10h12"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
    case "left":
      return (
        <svg {...common}>
          <path
            d="m12 4-6 6 6 6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "right":
      return (
        <svg {...common}>
          <path
            d="m8 4 6 6-6 6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path
            d="m4 10 4 4 8-8"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "edit":
      return (
        <svg {...common}>
          <path
            d="m12.6 4.4 3 3M3.5 16.5l3.2-.7L16 6.5a1.4 1.4 0 0 0-2-2l-9.3 9.3-.7 2.7Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "trash":
      return (
        <svg {...common}>
          <path
            d="M4 6h12m-10.5 0 .7 10h7.6l.7-10M8 6V4h4v2m-3 3v4m2-4v4"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path
            d="m5 5 10 10M15 5 5 15"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );
    case "bell":
      return (
        <svg {...common}>
          <path
            d="M5.5 8.5a4.5 4.5 0 0 1 9 0v3l1.5 2.5H4l1.5-2.5v-3ZM8.2 16.2a2 2 0 0 0 3.6 0"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "menu":
      return (
        <svg {...common}>
          <path
            d="M4 6h12M4 10h12M4 14h12"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );
    case "clock":
      return (
        <svg {...common}>
          <circle
            cx="10"
            cy="10"
            r="7"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M10 6v4l2.5 1.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "timer":
      return (
        <svg {...common}>
          <circle
            cx="10"
            cy="11"
            r="6"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M10 8v3l2 1.5M8 3h4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "receipt":
      return (
        <svg {...common}>
          <path
            d="M5 3h10v14l-2-1.2-1.5 1.2-1.5-1.2-1.5 1.2L7 15.8 5 17V3Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M8 7h4M8 10h4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "history":
      return (
        <svg {...common}>
          <path
            d="M3.5 10a6.5 6.5 0 1 0 2-4.7M3.5 3v3h3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M10 6.5V10l2.5 1.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "spark":
      return (
        <svg {...common}>
          <path
            d="m10 2 1.8 5.2L17 9l-5.2 1.8L10 16l-1.8-5.2L3 9l5.2-1.8L10 2ZM16 13l1 2.5 2.5 1-2.5 1L16 20l-1-2.5-2.5-1 2.5-1 1-2.5Z"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}
