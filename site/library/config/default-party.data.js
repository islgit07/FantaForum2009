/**
 * 【纯数据配置层 05】默认小队成员配置（内置常驻末号位「罗明」）与二值网点头像预设色盘
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.config.party = {
  avatarPalettes: [
    { id: "cobalt", label: "深钴蓝", hex: "#1B4696" },
    { id: "crimson", label: "朱砂红", hex: "#B8252A" },
    { id: "sepia", label: "焦茶棕", hex: "#4A3222" },
    { id: "teal", label: "松石青", hex: "#0F6B63" },
    { id: "violet", label: "幻梦紫", hex: "#5B289C" },
    { id: "obsidian", label: "铅印黑", hex: "#1E222B" }
  ],

  luomingBuiltInSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
    <defs>
      <radialGradient id="bg" cx="50%" cy="42%" r="62%">
        <stop offset="0%" stop-color="#e8edf5"/>
        <stop offset="70%" stop-color="#9aaec9"/>
        <stop offset="100%" stop-color="#475978"/>
      </radialGradient>
    </defs>
    <rect width="160" height="160" fill="url(#bg)"/>
    <path d="M22 160 C28 124 50 114 80 114 C110 114 132 124 138 160 Z" fill="#2c374b" stroke="#0f172a" stroke-width="4"/>
    <path d="M56 116 L80 144 L104 116" fill="#cbd5e1" stroke="#0f172a" stroke-width="3"/>
    <path d="M52 44 C34 20 26 28 32 46 C36 56 46 56 54 52" fill="#64748b" stroke="#0f172a" stroke-width="3.5"/>
    <circle cx="35" cy="36" r="6.5" fill="#ffffff" stroke="#0f172a" stroke-width="2.5"/>
    <circle cx="35" cy="36" r="2.8" fill="#0f172a"/>
    <path d="M108 44 C126 20 134 28 128 46 C124 56 114 56 106 52" fill="#64748b" stroke="#0f172a" stroke-width="3.5"/>
    <circle cx="125" cy="36" r="6.5" fill="#ffffff" stroke="#0f172a" stroke-width="2.5"/>
    <circle cx="125" cy="36" r="2.8" fill="#0f172a"/>
    <path d="M52 66 C52 102 64 116 80 116 C96 116 108 102 108 66 Z" fill="#f1f5f9" stroke="#0f172a" stroke-width="3.5"/>
    <path d="M48 64 L58 82 L66 68 L78 80 L88 67 L100 80 L112 64" fill="#334155" stroke="#0f172a" stroke-width="2.5"/>
    <ellipse cx="67" cy="80" rx="5.5" ry="4" fill="#ffffff" stroke="#0f172a" stroke-width="2.5"/>
    <circle cx="67" cy="80" r="2.3" fill="#0f172a"/>
    <ellipse cx="93" cy="80" rx="5.5" ry="4" fill="#ffffff" stroke="#0f172a" stroke-width="2.5"/>
    <circle cx="93" cy="80" r="2.3" fill="#0f172a"/>
    <path d="M56 90 Q80 85 104 90 L101 111 Q80 118 59 111 Z" fill="#475569" stroke="#0f172a" stroke-width="3"/>
    <polyline points="64,101 70,96 75,103 80,96 85,103 90,96 96,101" fill="none" stroke="#cbd5e1" stroke-width="2"/>
    <path d="M44 58 L52 30 Q80 22 108 30 L116 58 Z" fill="#3b4963" stroke="#0f172a" stroke-width="3.5"/>
    <path d="M28 62 Q80 48 132 62 Q80 72 28 62 Z" fill="#64748b" stroke="#0f172a" stroke-width="3.5"/>
  </svg>`,

  createDefaultParty() {
    return [
      {
        id: "npc_luoming",
        isCompanion: true,
        name: "罗明",
        player: "",
        prologueBuff: "clairvoyance",
        buffs: [],
        hp: 6,
        maxHp: 6,
        san: 3,
        maxSan: 3,
        deathSaves: { success: 0, fail: 0 },
        avatar: {
          sourceDataUrl: null,
          processedDataUrl: null,
          color: "#1B4696",
          mode: "bayer4",
          threshold: 128,
          contrast: 1.22,
          edgeStrength: 0.65,
          cropZoom: 1,
          cropPanX: 0,
          cropPanY: 0
        },
        equipments: ["item_twin_projector", null, null]
      }
    ];
  }
};
