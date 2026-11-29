const paths = {
  chevron: 'm14 6-6 6 6 6',
  move: 'M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8 3v4m8-4v4M4 10h16',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
  person: 'M15.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM5 20v-1a7 7 0 0 1 14 0v1',
  workspace: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
  backlog: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  board: 'M3 4h7v13H3zM14 4h7v8h-7z',
  iterations: 'M20 8a8 8 0 0 0-14-2L3 9m0-5v5h5m-4 7a8 8 0 0 0 14 2l3-3m0 5v-5h-5',
  notifications: 'M5 16h14l-2-3V9a5 5 0 0 0-10 0v4l-2 3Zm5 4h4',
  admin: 'M4 6h7m5 0h4M4 12h2m5 0h9M4 18h9m5 0h2M11 3v6M6 9v6m7 0v6',
  appearance: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 3v18',
  flag: 'M5 21V4c5-4 9 4 14 0v10c-5 4-9-4-14 0',
  logout: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 5 6 6',
  inbox: 'm3 14 4-9h10l4 9v5H3v-5Zm0 0h5l2 2h4l2-2h5',
  filter: 'M3 6h18M6 12h12M10 18h4',
  bookmark: 'M6 4h12v16l-6-4-6 4z',
} as const;

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
