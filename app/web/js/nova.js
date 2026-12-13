const NOVA_EYES = {
  default: '<ellipse cx="76" cy="110" rx="7" ry="9" fill="#20252B"/><ellipse cx="124" cy="110" rx="7" ry="9" fill="#20252B"/><circle cx="78.5" cy="106" r="2.4" fill="#fff"/><circle cx="126.5" cy="106" r="2.4" fill="#fff"/>',
  happy: '<path d="M67 113Q76 101 85 113M115 113Q124 101 133 113" stroke="#20252B" stroke-width="5" stroke-linecap="round" fill="none"/><path d="M93 171Q100 176 107 171" stroke="#20252B" stroke-width="3" stroke-linecap="round" fill="none"/>',
  thinking: '<ellipse cx="79" cy="106" rx="7" ry="9" fill="#20252B"/><ellipse cx="127" cy="106" rx="7" ry="9" fill="#20252B"/><circle cx="81.5" cy="101" r="2.4" fill="#fff"/><circle cx="129.5" cy="101" r="2.4" fill="#fff"/><circle cx="160" cy="58" r="4" fill="#527C82"/><circle cx="170" cy="44" r="5.5" fill="#527C82"/><circle cx="178" cy="26" r="7" fill="#527C82"/>',
  sleeping: '<path d="M67 110Q76 117 85 110M115 110Q124 117 133 110" stroke="#20252B" stroke-width="5" stroke-linecap="round" fill="none"/><text x="150" y="58" font-family="Poppins,sans-serif" font-weight="700" font-size="20" fill="#527C82">z</text><text x="164" y="38" font-family="Poppins,sans-serif" font-weight="700" font-size="14" fill="#527C82">z</text>',
  oops: '<circle cx="76" cy="110" r="6" fill="#20252B"/><circle cx="124" cy="110" r="6" fill="#20252B"/><path d="M66 96L84 100M134 96L116 100" stroke="#20252B" stroke-width="4" stroke-linecap="round"/><path d="M152 92C152 92 144 102 144 107C144 111.5 147.5 114 152 114C156.5 114 160 111.5 160 107C160 102 152 92 152 92Z" fill="#527C82"/>'
};

let novaId = 0;

function nova(mood) {
  const id = 'nv' + (novaId++);
  const head = 'M100 58C140 58 172 80 170 112C168 136 130 160 100 174C70 160 32 136 30 112C28 80 60 58 100 58Z';
  return `<svg viewBox="14 14 172 168" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="display:block;width:100%;height:auto">
    <defs><clipPath id="${id}"><path d="${head}"/></clipPath></defs>
    <path d="M52 92C44 60 46 34 58 22C72 30 88 50 96 70Z" fill="#F28C28"/>
    <path d="M148 92C156 60 154 34 142 22C128 30 112 50 104 70Z" fill="#F28C28"/>
    <path d="M60 80C56 60 58 44 63 36C72 44 80 56 86 68Z" fill="#20252B"/>
    <path d="M140 80C144 60 142 44 137 36C128 44 120 56 114 68Z" fill="#20252B"/>
    <circle cx="66" cy="50" r="1.6" fill="#F5F3EF"/><circle cx="71" cy="60" r="1" fill="#F5F3EF"/><circle cx="134" cy="52" r="1.2" fill="#F5F3EF"/>
    <path d="${head}" fill="#F28C28"/>
    <path clip-path="url(#${id})" d="M100 180C82 168 50 150 36 124C58 128 80 122 100 136C120 122 142 128 164 124C150 150 118 168 100 180Z" fill="#F5F3EF"/>
    <path d="M100 74C101 81 103 83 110 84C103 85 101 87 100 94C99 87 97 85 90 84C97 83 99 81 100 74Z" fill="#F5F3EF"/>
    ${NOVA_EYES[mood] || NOVA_EYES.default}
    <ellipse cx="100" cy="163" rx="9" ry="6.5" fill="#20252B"/>
  </svg>`;
}
