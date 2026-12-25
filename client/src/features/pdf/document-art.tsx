export function DocumentArt() {
  return <svg className="ps-art" viewBox="0 0 224 146" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="sheet" x2="0" y2="1"><stop stopColor="#fff"/><stop offset="1" stopColor="#f3f6fc"/></linearGradient>
      <linearGradient id="seal" x2="0.15" y2="1"><stop stopColor="#ff6756"/><stop offset="1" stopColor="#dc3228"/></linearGradient>
      <linearGradient id="land" x2="0.8" y2="1"><stop stopColor="#9fbaff"/><stop offset="1" stopColor="#5176d7"/></linearGradient>
    </defs>
    <g className="ps-sheet ps-back">
      <rect x="34" y="36" width="68" height="88" rx="7" fill="url(#sheet)" stroke="#d4dce8"/>
      <rect x="43" y="48" width="49" height="34" rx="3" fill="#e1ebff"/>
      <circle cx="54" cy="57" r="4" fill="#ffb65b"/>
      <path d="M43 75l10-10q2-2 4 0l6 6 11-14q2-3 5 0l13 15v7q0 3-3 3H46q-3 0-3-3z" fill="url(#land)"/>
      <path d="M45 92h45M45 100h33M45 108h39" stroke="#cad4e3" strokeWidth="3" strokeLinecap="round"/>
    </g>
    <g className="ps-sheet ps-front">
      <rect x="122" y="36" width="68" height="88" rx="7" fill="url(#sheet)" stroke="#d4dce8"/>
      <path d="M136 51h39M136 59h29M136 109h40" stroke="#c8d3e2" strokeWidth="3" strokeLinecap="round"/>
      <path d="M142 97V86m10 11V75m10 22V81m10 16V69" stroke="#45b3a5" strokeWidth="6" strokeLinecap="round"/>
    </g>
    <g className="ps-sheet">
      <path d="M78 12h53l23 23v78a8 8 0 0 1-8 8H78a8 8 0 0 1-8-8V20a8 8 0 0 1 8-8Z" fill="url(#sheet)" stroke="#ccd4e0"/>
      <path d="M130.5 12v16a7 7 0 0 0 7 7H154" fill="#e0e7f0" stroke="#ccd4e0"/>
      <path d="M85 35h28M85 47h53M85 57h46M85 67h52" stroke="#cbd4e2" strokeWidth="4" strokeLinecap="round"/>
      <rect x="82" y="79" width="60" height="29" rx="6" fill="url(#seal)"/>
      <path d="M94 100V87h4a4 4 0 0 1 0 8h-4m13-8v13h3q6 0 6-6.5t-6-6.5h-3m15 13V87h8m-8 6h6" stroke="white" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round"/>
    </g>
  </svg>
}
