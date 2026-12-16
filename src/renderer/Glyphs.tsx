// Небольшой набор значков для боковой панели и шапки.
type P = { size?: number };
const base = (size: number) => ({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true });

export const HomeGlyph = ({ size = 18 }: P) => (<svg {...base(size)}><path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" /></svg>);
export const StarGlyph = ({ size = 18 }: P) => (<svg {...base(size)}><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>);
export const FolderGlyph = ({ size = 18 }: P) => (<svg {...base(size)}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>);
export const TrayGlyph = ({ size = 16 }: P) => (<svg {...base(size)}><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8" /><path d="M12 16v4" /></svg>);
export const RefreshGlyph = ({ size = 16 }: P) => (<svg {...base(size)}><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></svg>);
export const BoltGlyph = ({ size = 18 }: P) => (<svg width={size} height={size} viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M13.2 2 4.5 13.6h6L9.6 22l9-12h-6z" /></svg>);
export const HelpGlyph = ({ size = 18 }: P) => (<svg {...base(size)}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.6 2.6 0 1 1 3.6 2.4c-.7.4-1.1.9-1.1 1.6" /><path d="M12 17h.01" /></svg>);
export const PlusGlyph = ({ size = 16 }: P) => (<svg {...base(size)}><path d="M12 5v14M5 12h14" /></svg>);
export const DownloadGlyph = ({ size = 16 }: P) => (<svg {...base(size)}><path d="M12 4v11" /><path d="M7 11l5 5 5-5" /><path d="M5 20h14" /></svg>);
export const UploadGlyph = ({ size = 16 }: P) => (<svg {...base(size)}><path d="M12 16V5" /><path d="M7 9l5-5 5 5" /><path d="M5 20h14" /></svg>);
