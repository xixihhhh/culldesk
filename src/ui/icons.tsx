import type { SVGProps } from 'react';

/**
 * Bespoke Geometric Aperture / Loupe Mark (Leica / Capture One Neutral Darkroom aesthetic).
 */
export function CullDeskMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" {...props}>
      <rect
        x="1.25"
        y="1.25"
        width="29.5"
        height="29.5"
        rx="6.5"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.25"
      />
      <circle cx="16" cy="16" r="10.2" stroke="currentColor" strokeWidth="1.45" />
      <circle cx="16" cy="16" r="4.4" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.15" />
      <path
        d="M16 5.8V9.2M16 22.8V26.2M5.8 16H9.2M22.8 16H26.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="square"
      />
      <path
        d="M12.2 11.6L17.8 11.6M20.4 13.8L17.6 18.6M19.8 20.4L14.2 20.4M11.6 18.2L14.4 13.4"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1"
      />
      <circle cx="16" cy="16" r="1.9" fill="#F59E0B" />
    </svg>
  );
}

export function IconCrown(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M2.2 12.2L1.5 5.2L5.2 7.8L8 3.2L10.8 7.8L14.5 5.2L13.8 12.2H2.2Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconCheck(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M3.2 8.4L6.4 11.6L12.8 4.6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconClose(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M4 4L12 12M12 4L4 12"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconFolder(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M2 4.2C2 3.5 2.5 3 3.2 3H6.3L7.7 4.6H12.8C13.5 4.6 14 5.1 14 5.8V11.8C14 12.5 13.5 13 12.8 13H3.2C2.5 13 2 12.5 2 11.8V4.2Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconCompare(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <rect x="2" y="2.5" width="5.2" height="5.2" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="8.8" y="2.5" width="5.2" height="5.2" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="2" y="9.2" width="5.2" height="4.8" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="8.8" y="9.2" width="5.2" height="4.8" rx="1" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

export function IconLoupe(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <circle cx="7" cy="7" r="4.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.5 10.5L13.8 13.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M7 5.2V8.8M5.2 7H8.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function IconCrosshair(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <circle cx="8" cy="8" r="4.5" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 1.5V4M8 12V14.5M1.5 8H4M12 8H14.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" />
    </svg>
  );
}

export function IconDownload(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M8 2.5V10.2M8 10.2L4.8 7M8 10.2L11.2 7M2.8 13H13.2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconSun(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M8 1.8V3.2M8 12.8V14.2M1.8 8H3.2M12.8 8H14.2M3.6 3.6L4.6 4.6M11.4 11.4L12.4 12.4M12.4 3.6L11.4 4.6M4.6 11.4L3.6 12.4"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconMoon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12.9 9.8A5.4 5.4 0 0 1 6.2 3.1a5.4 5.4 0 1 0 6.7 6.7Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconLayers(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M8 2.5L14 5.8L8 9.1L2 5.8L8 2.5Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M2.5 9.2L8 12.2L13.5 9.2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconBlinkies(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
      <path d="M2 13.5L14 2.5" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="5.2" cy="5.8" r="1.4" fill="#EF4444" />
      <circle cx="10.8" cy="10.2" r="1.4" fill="#4A90E2" />
    </svg>
  );
}

export function IconSearch(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" strokeWidth="1.35" />
      <path d="M10.7 10.7L13.8 13.8" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
    </svg>
  );
}

export function IconInstallApp(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <rect x="2.2" y="2.5" width="11.6" height="8.2" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5.5 13.5H10.5M8 10.7V13.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M8 4.4V8.5M8 8.5L6.2 6.8M8 8.5L9.8 6.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
