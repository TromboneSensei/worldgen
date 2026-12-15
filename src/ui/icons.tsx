// Inline SVG icons (no icon font, nothing to download).
import type { JSX } from 'preact';

type P = { size?: number };

function Svg({ size = 18, children }: P & { children: JSX.Element | JSX.Element[] }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const IconPlay = (p: P) => <Svg {...p}><path d="M7 5l12 7-12 7z" fill="currentColor" /></Svg>;
export const IconPause = (p: P) => <Svg {...p}><g fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></g></Svg>;
export const IconStep = (p: P) => <Svg {...p}><g><path d="M6 5l9 7-9 7z" fill="currentColor" /><path d="M18 5v14" /></g></Svg>;
export const IconFaster = (p: P) => <Svg {...p}><g fill="currentColor"><path d="M4 6l8 6-8 6z" /><path d="M12 6l8 6-8 6z" /></g></Svg>;
export const IconSlower = (p: P) => <Svg {...p}><g fill="currentColor"><path d="M20 6l-8 6 8 6z" /><path d="M12 6l-8 6 8 6z" /></g></Svg>;
export const IconGlobe = (p: P) => <Svg {...p}><g><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18" /></g></Svg>;
export const IconLayers = (p: P) => <Svg {...p}><g><path d="M12 3l9 5-9 5-9-5z" /><path d="M3 13l9 5 9-5" /></g></Svg>;
export const IconInfo = (p: P) => <Svg {...p}><g><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></g></Svg>;
export const IconTech = (p: P) => <Svg {...p}><g><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="12" cy="18" r="2.5" /><path d="M7.5 8l3.5 7.5M16.5 8L13 15.5M8.5 6h7" /></g></Svg>;
export const IconGauge = (p: P) => <Svg {...p}><g><path d="M4 16a8 8 0 1116 0" /><path d="M12 16l4-5" /><path d="M4 20h16" /></g></Svg>;
export const IconSave = (p: P) => <Svg {...p}><g><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></g></Svg>;
export const IconList = (p: P) => <Svg {...p}><g><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" fill="currentColor" /><circle cx="4.5" cy="12" r="1" fill="currentColor" /><circle cx="4.5" cy="18" r="1" fill="currentColor" /></g></Svg>;
export const IconHelp = (p: P) => <Svg {...p}><g><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 114 2c-1 .7-1.5 1.2-1.5 2.5M12 17v.5" /></g></Svg>;
export const IconClose = (p: P) => <Svg {...p}><path d="M6 6l12 12M18 6L6 18" /></Svg>;
export const IconChevron = (p: P) => <Svg {...p}><path d="M6 9l6 6 6-6" /></Svg>;
export const IconGrip = (p: P) => <Svg {...p}><g fill="currentColor" stroke="none"><circle cx="9" cy="6" r="1.4" /><circle cx="15" cy="6" r="1.4" /><circle cx="9" cy="12" r="1.4" /><circle cx="15" cy="12" r="1.4" /><circle cx="9" cy="18" r="1.4" /><circle cx="15" cy="18" r="1.4" /></g></Svg>;
export const IconCopy = (p: P) => <Svg {...p}><g><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3" /></g></Svg>;
export const IconDice = (p: P) => <Svg {...p}><g><rect x="4" y="4" width="16" height="16" rx="3" /><g fill="currentColor" stroke="none"><circle cx="9" cy="9" r="1.4" /><circle cx="15" cy="15" r="1.4" /><circle cx="15" cy="9" r="1.4" /><circle cx="9" cy="15" r="1.4" /></g></g></Svg>;
export const IconSpark = (p: P) => <Svg {...p}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18" /></Svg>;
export const IconBack = (p: P) => <Svg {...p}><path d="M15 5l-7 7 7 7" /></Svg>;
export const IconMore = (p: P) => <Svg {...p}><g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></g></Svg>;
export const IconTarget = (p: P) => <Svg {...p}><g><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" fill="currentColor" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></g></Svg>;
export const IconDownload = (p: P) => <Svg {...p}><g><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></g></Svg>;
export const IconUpload = (p: P) => <Svg {...p}><g><path d="M12 20V9M7 14l5-5 5 5M5 4h14" /></g></Svg>;
export const IconTrash = (p: P) => <Svg {...p}><g><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></g></Svg>;
export const IconLeaf = (p: P) => <Svg {...p}><g><path d="M5 19c0-8 5-14 15-15-1 10-7 15-15 15z" /><path d="M5 19l8-8" /></g></Svg>;
