import type { ReactNode } from "react";
import { useEffect } from "react";

export type IconName =
	| "calendar"
	| "tasks"
	| "users"
	| "repeat"
	| "plus"
	| "left"
	| "right"
	| "check"
	| "edit"
	| "trash"
	| "close"
	| "clock"
	| "spark"
	| "timer"
	| "receipt"
	| "history";

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
	const common = {
		width: size,
		height: size,
		viewBox: "0 0 20 20",
		fill: "none",
		"aria-hidden": true as const,
	};
	switch (name) {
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

export function IconButton({
	label,
	onClick,
	icon,
	danger = false,
}: {
	label: string;
	onClick: () => void;
	icon: IconName;
	danger?: boolean;
}) {
	return (
		<button
			type="button"
			title={label}
			aria-label={label}
			onClick={onClick}
			className={`grid h-8 w-8 place-items-center rounded-lg border bg-white transition hover:bg-stone-50 ${danger ? "border-red-100 text-red-500 hover:border-red-200 hover:bg-red-50" : "border-stone-200 text-stone-500 hover:border-emerald-200 hover:text-emerald-700"}`}
		>
			<Icon name={icon} size={15} />
		</button>
	);
}

export function Field({
	children,
	label,
	hint,
}: {
	children: ReactNode;
	label: string;
	hint?: string;
}) {
	return (
		<label className="grid gap-1.5 text-xs font-semibold text-stone-600">
			<span>{label}</span>
			{children}
			{hint && (
				<span className="text-[11px] font-normal leading-5 text-stone-400">
					{hint}
				</span>
			)}
		</label>
	);
}

export function Modal({
	children,
	title,
	eyebrow,
	description,
	onClose,
	wide = false,
}: {
	children: ReactNode;
	title: string;
	eyebrow: string;
	description: string;
	onClose: () => void;
	wide?: boolean;
}) {
	useEffect(() => {
		const listener = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", listener);
		return () => window.removeEventListener("keydown", listener);
	}, [onClose]);

	return (
		<div
			role="presentation"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
		>
			<section
				role="dialog"
				aria-modal="true"
				aria-labelledby="dialog-title"
				className={`max-h-[90vh] w-full ${wide ? "max-w-3xl" : "max-w-xl"} overflow-y-auto rounded-2xl border border-stone-200 bg-white shadow-2xl`}
			>
				<header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-stone-100 bg-white px-5 py-4">
					<div>
						<div className="text-[10px] font-bold uppercase tracking-[.12em] text-emerald-700">
							{eyebrow}
						</div>
						<h2
							id="dialog-title"
							className="mt-1 text-lg font-bold tracking-tight text-slate-800"
						>
							{title}
						</h2>
						<p className="mt-1 text-xs leading-5 text-stone-500">
							{description}
						</p>
					</div>
					<button
						type="button"
						onClick={onClose}
						aria-label="Close dialog"
						className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-stone-200 text-stone-500 hover:bg-stone-50"
					>
						<Icon name="close" size={15} />
					</button>
				</header>
				<div className="p-5">{children}</div>
			</section>
		</div>
	);
}

export function Button({
	children,
	primary = false,
	onClick,
	type = "button",
	disabled = false,
}: {
	children: ReactNode;
	primary?: boolean;
	onClick?: () => void;
	type?: "button" | "submit";
	disabled?: boolean;
}) {
	return (
		<button
			type={type}
			onClick={onClick}
			disabled={disabled}
			className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border px-3.5 text-xs font-bold transition disabled:opacity-60 ${primary ? "border-emerald-800 bg-emerald-800 text-white hover:bg-emerald-900" : "border-stone-200 bg-white text-stone-600 hover:border-emerald-200 hover:bg-emerald-50/40"}`}
		>
			{children}
		</button>
	);
}

export function PageHeading({
	eyebrow,
	title,
	subtitle,
	children,
}: {
	eyebrow: string;
	title: string;
	subtitle: string;
	children?: ReactNode;
}) {
	return (
		<div className="mb-6 flex flex-wrap items-start justify-between gap-4">
			<div>
				<div className="text-[10px] font-bold uppercase tracking-[.14em] text-emerald-700">
					{eyebrow}
				</div>
				<h1 className="mb-1 mt-2 text-3xl font-extrabold tracking-tight text-slate-800">
					{title}
				</h1>
				<p className="mb-0 max-w-2xl text-sm leading-6 text-stone-500">
					{subtitle}
				</p>
			</div>
			{children && (
				<div className="flex flex-wrap items-center gap-2">{children}</div>
			)}
		</div>
	);
}

export function Stat({
	icon,
	number,
	label,
	tone,
}: {
	icon: IconName;
	number: number;
	label: string;
	tone: "green" | "blue" | "amber";
}) {
	const colors = {
		green: "bg-emerald-50 text-emerald-700",
		blue: "bg-blue-50 text-blue-700",
		amber: "bg-amber-50 text-amber-700",
	};
	return (
		<div className="flex min-h-[74px] items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3">
			<div
				className={`grid h-10 w-10 place-items-center rounded-xl ${colors[tone]}`}
			>
				<Icon name={icon} size={19} />
			</div>
			<div>
				<div className="font-mono text-xl font-bold tracking-tight text-slate-800">
					{number}
				</div>
				<div className="mt-0.5 text-[11px] text-stone-500">{label}</div>
			</div>
		</div>
	);
}

export function SectionHeading({
	title,
	subtitle,
}: {
	title: string;
	subtitle?: string;
}) {
	return (
		<div className="mb-3">
			<h2 className="text-base font-bold text-slate-800">{title}</h2>
			{subtitle && (
				<p className="mb-0 mt-1 text-xs text-stone-500">{subtitle}</p>
			)}
		</div>
	);
}

export function Panel({
	title,
	subtitle,
	children,
}: {
	title: string;
	subtitle: string;
	children: ReactNode;
}) {
	return (
		<section className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
			<header className="border-b border-stone-100 px-4 py-4">
				<h2 className="text-sm font-bold text-slate-800">{title}</h2>
				<p className="mb-0 mt-1 text-[11px] leading-5 text-stone-500">
					{subtitle}
				</p>
			</header>
			<div className="p-4">{children}</div>
		</section>
	);
}

export function EmptyState({ children }: { children: ReactNode }) {
	return (
		<div className="rounded-lg border border-dashed border-stone-200 px-4 py-6 text-center text-xs leading-5 text-stone-500">
			{children}
		</div>
	);
}

export function formatDate(
	value: string,
	options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
): string {
	return new Intl.DateTimeFormat("en-US", options).format(
		new Date(`${value}T12:00:00`),
	);
}
