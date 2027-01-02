export interface SubagentGraphIconProps {
  readonly className?: string;
}

export function PlayIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M4.75 3.25L12.75 8L4.75 12.75Z" />
    </svg>
  );
}

export function PauseIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <rect height="9.5" rx="0.75" width="3" x="3.5" y="3.25" />
      <rect height="9.5" rx="0.75" width="3" x="9.5" y="3.25" />
    </svg>
  );
}

export function FitViewIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M2.5 5.5V3.5a1 1 0 0 1 1-1h2" />
      <path d="M10.5 2.5h2a1 1 0 0 1 1 1v2" />
      <path d="M13.5 10.5v2a1 1 0 0 1-1 1h-2" />
      <path d="M5.5 13.5h-2a1 1 0 0 1-1-1v-2" />
      <rect height="4" rx="0.75" width="4" x="6" y="6" />
    </svg>
  );
}

export function SlidersIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M2 3.5h2M7 3.5h7M2 8h7M12 8h2M2 12.5h3M8 12.5h6" />
      <circle cx="5.5" cy="3.5" r="1.5" />
      <circle cx="10.5" cy="8" r="1.5" />
      <circle cx="6.5" cy="12.5" r="1.5" />
    </svg>
  );
}

export function InspectorIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <rect height="12" rx="2" width="12" x="2" y="2" />
      <path d="M10 2v12" />
    </svg>
  );
}

export function PathTraceIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <circle cx="3.75" cy="12.25" r="1.75" />
      <circle cx="12.25" cy="3.75" r="1.75" />
      <path d="M5.5 12.25h3.25a2.125 2.125 0 0 0 0-4.25h-1.5a2.125 2.125 0 0 1 0-4.25h3.25" />
    </svg>
  );
}

export function OrbitIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <circle cx="8" cy="8" r="2" />
      <circle cx="12.25" cy="3.75" r="1.5" />
      <circle cx="3.75" cy="12.25" r="1.5" />
      <path d="M2.8 11A6 6 0 0 1 11 2.8" />
      <path d="M13.2 5A6 6 0 0 1 5 13.2" />
    </svg>
  );
}

export function SparkleIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M7 3.5Q7 8.75 12.25 8.75Q7 8.75 7 14Q7 8.75 1.75 8.75Q7 8.75 7 3.5Z" />
      <path d="M12.5 2v3M11 3.5h3" />
    </svg>
  );
}

export function GlobeIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <circle cx="8" cy="8" r="6" />
      <ellipse cx="8" cy="8" rx="2.75" ry="6" />
      <line x1="2" x2="14" y1="8" y2="8" />
    </svg>
  );
}

export function FocusTargetIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <circle cx="8" cy="8" r="4.5" />
      <circle cx="8" cy="8" r="1.25" />
      <path d="M8 1.75V3.5M8 12.5v1.75M1.75 8H3.5M12.5 8h1.75" />
    </svg>
  );
}

export function PinIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M3.5 8L6.25 7.25L9.5 2.75L13.25 6.5L8.75 9.75L8 12.5Z" />
      <path d="M5.75 10.25L2.5 13.5" />
    </svg>
  );
}

export function KeyboardMiniIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <rect height="9" rx="1.75" width="13" x="1.5" y="3.5" />
      <path d="M4.25 6.5h0.5M7.75 6.5h0.5M11.25 6.5h0.5M5.25 9.5h5.5" />
    </svg>
  );
}

export function ListViewIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M5.75 4h7.75M5.75 8h7.75M5.75 12h7.75" />
      <path d="M2.5 4h0.25M2.5 8h0.25M2.5 12h0.25" />
    </svg>
  );
}

export function Cube3dIcon({ className }: SubagentGraphIconProps = {}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M8 2L13.2 5v6L8 14l-5.2-3V5L8 2Z" />
      <path d="M2.8 5L8 8l5.2-3" />
      <path d="M8 8v6" />
    </svg>
  );
}
