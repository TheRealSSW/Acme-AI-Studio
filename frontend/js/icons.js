// DevFlow Studio — Crisp inline SVG icons matching the reference UI

export function uiIcon(name, size = 15, cls = "") {
  const s = size;
  const attrs = `width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="${cls}"`;
  const map = {
    plus: `<svg ${attrs}><path d="M12 5v14M5 12h14"/></svg>`,
    chevronDown: `<svg ${attrs}><path d="m6 9 6 6 6-6"/></svg>`,
    chevronRight: `<svg ${attrs}><path d="m9 18 6-6-6-6"/></svg>`,
    chevronsUpDown: `<svg ${attrs}><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>`,
    search: `<svg ${attrs}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
    folder: `<svg ${attrs}><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>`,
    folderOpen: `<svg ${attrs}><path d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2"/></svg>`,
    key: `<svg ${attrs}><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>`,
    keyTile: `<svg ${attrs}><path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/></svg>`,
    database: `<svg ${attrs}><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>`,
    workflow: `<svg ${attrs}><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
    bot: `<svg ${attrs}><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4"/><circle cx="12" cy="3" r="1"/><circle cx="9" cy="14" r="1" fill="currentColor"/><circle cx="15" cy="14" r="1" fill="currentColor"/><path d="M2 14h2M20 14h2"/></svg>`,
    card: `<svg ${attrs}><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>`,
    cloud: `<svg ${attrs}><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>`,
    webhook: `<svg ${attrs}><circle cx="18" cy="18" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="12" cy="6" r="3"/><path d="M10.5 8.5 7.5 15.5M13.5 8.5l3 7M9 18h6"/></svg>`,
    settings: `<svg ${attrs}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
    history: `<svg ${attrs}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>`,
    lock: `<svg ${attrs}><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
    activity: `<svg ${attrs}><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`,
    shield: `<svg ${attrs}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
    users: `<svg ${attrs}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    code: `<svg ${attrs}><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
    eye: `<svg ${attrs}><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`,
    eyeOff: `<svg ${attrs}><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`,
    copy: `<svg ${attrs}><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
    bolt: `<svg ${attrs}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    pencil: `<svg ${attrs}><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`,
    more: `<svg ${attrs}><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/></svg>`,
    trash: `<svg ${attrs}><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
    x: `<svg ${attrs}><path d="M18 6 6 18M6 6l12 12"/></svg>`,
    play: `<svg ${attrs}><polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/></svg>`,
    download: `<svg ${attrs}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    upload: `<svg ${attrs}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
    file: `<svg ${attrs}><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg>`,
    table: `<svg ${attrs}><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/></svg>`,
    terminal: `<svg ${attrs}><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>`,
    check: `<svg ${attrs}><polyline points="20 6 9 17 4 12"/></svg>`,
    external: `<svg ${attrs}><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
    sparkles: `<svg ${attrs}><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z"/></svg>`,
    chat: `<svg ${attrs}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
    columns: `<svg ${attrs}><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>`,
    paperclip: `<svg ${attrs}><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`,
    send: `<svg ${attrs}><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`,
    stop: `<svg ${attrs}><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" stroke="none"/></svg>`,
    book: `<svg ${attrs}><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>`,
    cpu: `<svg ${attrs}><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/></svg>`,
    wallet: `<svg ${attrs}><path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/></svg>`,
    pin: `<svg ${attrs}><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg>`,
    refresh: `<svg ${attrs}><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M3 21v-5h5"/></svg>`,
    globe: `<svg ${attrs}><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
    fileCode: `<svg ${attrs}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/></svg>`,
  };
  return map[name] || map.folder;
}

export function workspaceLogo(size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none">
    <path d="M12 2 4 6.5v11L12 22l8-4.5v-11L12 2Z" fill="#232a3e"/>
    <path d="M12 2 4 6.5 12 11l8-4.5L12 2Z" fill="#7c6cff"/>
    <path d="M4 6.5v11L12 22V11L4 6.5Z" fill="#4f9eff"/>
    <path d="M20 6.5v11L12 22V11l8-4.5Z" fill="#32d583"/>
    <path d="M12 7.2 8.2 9.4v4.4L12 16l3.8-2.2V9.4L12 7.2Z" fill="#181d2b" opacity="0.6"/>
  </svg>`;
}

export function avatarSvg(size = 28) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 36 36" fill="none">
    <rect width="36" height="36" rx="18" fill="#2a354d"/>
    <circle cx="18" cy="18" r="18" fill="url(#av_bg)"/>
    <circle cx="18" cy="13.5" r="5.8" fill="#f1c7a7"/>
    <path d="M12.2 12.6c0-4.2 2.5-6.6 5.8-6.6s5.8 2.4 5.8 6.6c-1.2-2.2-3.3-3-5.8-3s-4.6.8-5.8 3Z" fill="#2c221d"/>
    <path d="M7.5 34c1.3-6.6 5.4-10.2 10.5-10.2s9.2 3.6 10.5 10.2" fill="#e6ecf7"/>
    <path d="M14.5 24.4 18 29l3.5-4.6" fill="#5a67f2"/>
    <defs>
      <linearGradient id="av_bg" x1="0" y1="0" x2="36" y2="36">
        <stop stop-color="#3c4b6e"/>
        <stop offset="1" stop-color="#1e273d"/>
      </linearGradient>
    </defs>
  </svg>`;
}

export function providerIcon(provider, size = 18) {
  const p = (provider || "custom").toLowerCase();
  const s = size;

  if (p === "openai") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9.5" stroke="#d9e0ec" stroke-width="1.35" stroke-dasharray="3.2 1.8" opacity="0.25"/>
      <path d="M12 4.3a3.6 3.6 0 0 1 3.4 2.4 3.6 3.6 0 0 1 3.2 4.7 3.6 3.6 0 0 1-1.3 5.1 3.6 3.6 0 0 1-5.3 1.4 3.6 3.6 0 0 1-5.3-1.4 3.6 3.6 0 0 1-1.3-5.1A3.6 3.6 0 0 1 8.6 6.7 3.6 3.6 0 0 1 12 4.3Z" stroke="#eef2f8" stroke-width="1.5"/>
      <circle cx="12" cy="12" r="2.6" stroke="#eef2f8" stroke-width="1.4"/>
      <path d="M12 9.4V4.8M14.3 10.7l3.8-2.2M14.3 13.3l3.8 2.2M12 14.6v4.6M9.7 13.3l-3.8 2.2M9.7 10.7 5.9 8.5" stroke="#eef2f8" stroke-width="1.2"/>
    </svg>`;
  }

  if (p === "anthropic" || p === "claude") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#d97757"/>
      <text x="12" y="16" text-anchor="middle" fill="#181210" font-family="Inter, sans-serif" font-size="10.5" font-weight="800">AI</text>
    </svg>`;
  }

  if (p === "pinecone") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="4.5" r="1.7" fill="#e6ecf7"/>
      <circle cx="17.3" cy="6.7" r="1.6" fill="#cdd6e8"/>
      <circle cx="19.5" cy="12" r="1.7" fill="#e6ecf7"/>
      <circle cx="17.3" cy="17.3" r="1.6" fill="#b8c4db"/>
      <circle cx="12" cy="19.5" r="1.7" fill="#e6ecf7"/>
      <circle cx="6.7" cy="17.3" r="1.6" fill="#cdd6e8"/>
      <circle cx="4.5" cy="12" r="1.7" fill="#e6ecf7"/>
      <circle cx="6.7" cy="6.7" r="1.6" fill="#b8c4db"/>
      <circle cx="12" cy="12" r="2.2" fill="#ffffff"/>
    </svg>`;
  }

  if (p === "stripe") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#635bff"/>
      <text x="12" y="16.5" text-anchor="middle" fill="#ffffff" font-family="Inter, sans-serif" font-size="13" font-weight="800">S</text>
    </svg>`;
  }

  if (p === "aws") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <text x="12" y="12.5" text-anchor="middle" fill="#eef1f7" font-family="Inter, sans-serif" font-size="8.6" font-weight="700" letter-spacing="-0.3">aws</text>
      <path d="M5.5 16c4 2.7 9 2.7 13 0" stroke="#ff9900" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M16.8 15.2l2.1.4-.7 2" stroke="#ff9900" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  if (p === "aws-s3" || p === "s3") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="M5 6.5 12 4l7 2.5v11L12 20l-7-2.5v-11Z" fill="#d96b27"/>
      <path d="M5 6.5 12 9l7-2.5L12 4 5 6.5Z" fill="#f39c4b"/>
      <path d="M12 9v11l7-2.5v-11L12 9Z" fill="#b8531b"/>
      <ellipse cx="12" cy="12.5" rx="3.2" ry="1.3" stroke="#fff3e6" stroke-width="1.3"/>
    </svg>`;
  }

  if (p === "supabase") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="M13.2 21c-.5.6-1.5.2-1.5-.6v-6.9h7.8c1 0 1.5 1.2.9 1.9L13.2 21Z" fill="#3ecf8e"/>
      <path d="M10.8 3c.5-.6 1.5-.2 1.5.6v6.9H4.5c-1 0-1.5-1.2-.9-1.9L10.8 3Z" fill="#24b47e"/>
    </svg>`;
  }

  if (p === "github") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path fill="#f0f3f9" d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.15-1.11-1.46-1.11-1.46-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.95 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.58 9.58 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.85-2.34 4.7-4.57 4.94.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z"/>
    </svg>`;
  }

  if (p === "google" || p === "gcs" || p === "gcp") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="M12.2 10.6h6.9c.1.5.2 1 .2 1.6 0 4.2-2.8 7.2-7.1 7.2A7.2 7.2 0 1 1 12.2 5c1.9 0 3.5.7 4.8 1.9l-2 2A4.2 4.2 0 0 0 12.2 7.8a4.4 4.4 0 1 0 0 8.8c2.2 0 3.8-1.2 4.2-3.1h-4.2v-2.9Z" fill="#4285f4"/>
      <path d="M6.2 7.6A7.2 7.2 0 0 1 17 6.9l-2 2a4.3 4.3 0 0 0-6.6.8L6.2 7.6Z" fill="#ea4335"/>
      <path d="M5 12.2c0-1.7.6-3.2 1.5-4.4l2.2 1.9a4.4 4.4 0 0 0 0 5l-2.2 1.9A7.2 7.2 0 0 1 5 12.2Z" fill="#fbbc05"/>
      <path d="M12.2 19.4a7.2 7.2 0 0 1-5.7-2.8l2.2-1.9c.8 1.2 2 1.9 3.5 1.9 1.6 0 2.9-.6 3.7-1.7l2.2 1.8a6.8 6.8 0 0 1-5.9 2.7Z" fill="#34a853"/>
    </svg>`;
  }

  if (p === "azure") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="M11.6 3.5 4.2 18.2h4.7l4.6-10.2-1.9-4.5Z" fill="#3b9ef8"/>
      <path d="M12.9 4.5 9.8 13.7l5.8 1.1-7.4 4.7h11.6L12.9 4.5Z" fill="#0078d4"/>
    </svg>`;
  }

  if (p === "postgres" || p === "postgresql") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="M12 3.2c-4.5 0-7.5 2.7-7.5 6.8 0 2.9 1.5 5 3.6 6v4.3l2.6-1.4c.4.1.9.1 1.3.1 4.5 0 7.5-2.7 7.5-6.8S16.5 3.2 12 3.2Z" fill="#336791"/>
      <path d="M14.2 9.2a2.2 2.2 0 1 1 0 4.4c-.6 0-1.2-.2-1.6-.7v5.2" stroke="#eef4fa" stroke-width="1.5" stroke-linecap="round"/>
      <circle cx="9.6" cy="9.2" r="1.1" fill="#ffffff"/>
      <path d="M16.2 15.2c1.2-.8 2.1-2.1 2.2-3.7" stroke="#9ec4e5" stroke-width="1.3" stroke-linecap="round"/>
    </svg>`;
  }

  if (p === "mongodb" || p === "mongo") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="M12 2.5C8.5 7 6.5 10.6 6.5 14c0 3.7 2.4 6.5 5 7.4l.5 1.1.5-1.1c2.6-.9 5-3.7 5-7.4 0-3.4-2-7-5.5-11.5Z" fill="#47a248"/>
      <path d="M12 2.5v19.9c2.6-.9 5-3.7 5-7.4 0-3.4-2-7-5-12.5Z" fill="#3fa037"/>
      <path d="M12 6.5v14.8" stroke="#d9f2d9" stroke-width="1" opacity="0.6"/>
    </svg>`;
  }

  if (p === "redis") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="m12 14.2-8-3.2 8-3.2 8 3.2-8 3.2Z" fill="#a41e11"/>
      <path d="m4 14.4 8 3.2 8-3.2v2.4l-8 3.2-8-3.2v-2.4Z" fill="#dc382d"/>
      <path d="m12 11.4-8-3.2L12 5l8 3.2-8 3.2Z" fill="#ef4e42"/>
      <circle cx="12" cy="8.2" r="1.3" fill="#ffffff"/>
    </svg>`;
  }

  if (p === "mysql") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="M5 17c1.6-5.2 4.6-9.5 9.8-10.5-1.5 2.4-.7 4.2 1.2 4.6 1.9.4 3.2-.5 3.6-1.8-.4 3.8-2.9 6.6-6.9 7.3-2.6.5-5.3.2-7.7.4Z" fill="#2b8cbe"/>
      <path d="M14.8 6.5c-1.5 2.4-.7 4.2 1.2 4.6" stroke="#f29111" stroke-width="1.3" stroke-linecap="round"/>
      <circle cx="13.5" cy="9.5" r=".9" fill="#ffffff"/>
    </svg>`;
  }

  if (p === "sqlite") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="4" y="3.5" width="16" height="17" rx="3" fill="#1b3a57" stroke="#53a7e0" stroke-width="1.2"/>
      <path d="M16.5 5.5c-3.5 2.2-6 6-7 11.5 2.8-2 5.2-5 7-11.5Z" fill="#77c3f2"/>
    </svg>`;
  }

  if (p === "cloudflare") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <path d="M7.5 17h10.2a3.3 3.3 0 0 0 .5-6.5 4.8 4.8 0 0 0-9.1-1.2A3.7 3.7 0 0 0 7.5 17Z" fill="#f38020"/>
    </svg>`;
  }

  if (p === "huggingface") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9.5" fill="#ffbd39"/>
      <circle cx="9" cy="10.5" r="1.2" fill="#221f1c"/>
      <circle cx="15" cy="10.5" r="1.2" fill="#221f1c"/>
      <path d="M8.5 14c1 2 6 2 7 0" stroke="#221f1c" stroke-width="1.4" stroke-linecap="round"/>
    </svg>`;
  }

  if (p === "slack") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="3" y="10" width="8" height="3.2" rx="1.6" fill="#36c5f0"/>
      <rect x="10.8" y="3" width="3.2" height="8" rx="1.6" fill="#2eb67d"/>
      <rect x="13" y="10.8" width="8" height="3.2" rx="1.6" fill="#ecb22e"/>
      <rect x="10" y="13" width="3.2" height="8" rx="1.6" fill="#e01e5a"/>
    </svg>`;
  }

  if (p === "resend") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#252c3f" stroke="#475370"/>
      <text x="12" y="16" text-anchor="middle" fill="#ffffff" font-family="Inter, sans-serif" font-size="11.5" font-weight="700">R</text>
    </svg>`;
  }

  if (p === "ollama") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="6" fill="#202634" stroke="#4b566f"/>
      <path d="M8.5 9V6.5a1.5 1.5 0 0 1 3 0V9M12.5 9V6.5a1.5 1.5 0 0 1 3 0V9" stroke="#eef2f8" stroke-width="1.35" stroke-linecap="round"/>
      <rect x="7" y="9" width="10" height="8.5" rx="4.2" fill="#eef2f8"/>
      <circle cx="10.2" cy="12.6" r="1" fill="#181c26"/>
      <circle cx="13.8" cy="12.6" r="1" fill="#181c26"/>
      <path d="M10.8 15h2.4" stroke="#181c26" stroke-width="1.2" stroke-linecap="round"/>
    </svg>`;
  }

  if (p === "lmstudio") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#4f46e5"/>
      <path d="M7 7v10h4M13 17V7l2.5 5 2.5-5v10" stroke="#ffffff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  if (p === "llamacpp") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#1f3b4d" stroke="#38bdf8"/>
      <text x="12" y="15.5" text-anchor="middle" fill="#7dd3fc" font-family="Inter, sans-serif" font-size="8.5" font-weight="800">C++</text>
    </svg>`;
  }

  if (p === "cli_agent") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#162b22" stroke="#34d399"/>
      <path d="m7 9 3 3-3 3M12.5 15H17" stroke="#46e08f" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  if (p === "openrouter") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#2d2645" stroke="#8b5cf6"/>
      <path d="M6 12h4l3-4h5M10 12l3 4h5" stroke="#c4b5fd" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  if (p === "groq") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#f55036"/>
      <text x="12" y="15.5" text-anchor="middle" fill="#ffffff" font-family="Inter, sans-serif" font-size="10.5" font-weight="800">G</text>
    </svg>`;
  }

  if (p === "deepseek") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#2563eb"/>
      <text x="12" y="15.5" text-anchor="middle" fill="#ffffff" font-family="Inter, sans-serif" font-size="9.5" font-weight="800">DS</text>
    </svg>`;
  }

  if (p === "antigravity") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#182236" stroke="#4f8cff"/>
      <path d="M12 5.5 17.5 17.5h-2.4l-3.1-7-3.1 7H6.5L12 5.5Z" fill="#70a5ff"/>
      <circle cx="12" cy="16.2" r="1.4" fill="#46e08f"/>
    </svg>`;
  }

  if (p === "perplexity") {
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#152b2e" stroke="#22b8cf"/>
      <path d="M12 5v14M7 9l5 3 5-3M7 15l5-3 5 3" stroke="#66d9e8" stroke-width="1.5" stroke-linecap="round"/>
    </svg>`;
  }

  if (p === "claude_code") return providerIcon("anthropic", size);
  if (p === "gemini_cli" || p === "aistudio") return providerIcon("google", size);
  if (p === "codex_cli") return providerIcon("openai", size);
  if (p === "gh_copilot") return providerIcon("github", size);

  return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none">
    <rect x="3" y="3" width="18" height="18" rx="5" fill="#303b57"/>
    <text x="12" y="16" text-anchor="middle" fill="#dce4f5" font-family="Inter, sans-serif" font-size="11" font-weight="700">${(p[0] || "K").toUpperCase()}</text>
  </svg>`;
}
