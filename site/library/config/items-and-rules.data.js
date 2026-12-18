/**
 * 【纯数据配置层 01】全局规则、《闻知读书卷》等级表、序章专精、状态Buff词库与全道具图鉴
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.config.rules = {
  campaignMeta: {
    title: "怪啖论坛 · 「书海迷踪」支线",
    subtitle: "FANTAFORUM // LABYRINTH OF LORE",
    systemTag: "SANDBOX_OS v2.1",
    locationName: "闻山市仙江区 · 里界闻知图书馆"
  },

  // 固有序章专精（对齐《通用探索与战斗规则》）
  prologueBuffs: [
    { id: "none", label: "无专精", short: "无", defaultHp: 8, desc: "常规面板，各项检定按基准结算。" },
    { id: "combat", label: "战斗专精", short: "战斗", defaultHp: 8, desc: "战斗相关判定 DC-2（初始 HP 8 / SAN 3）。" },
    { id: "investigate", label: "专心调查", short: "调查", defaultHp: 9, desc: "线索调查相关判定 DC-2，HP+1（初始 HP 9 / SAN 3）。" },
    { id: "balanced", label: "均衡主义", short: "均衡", defaultHp: 9, desc: "战斗与调查判定均 DC-1，HP+1（初始 HP 9 / SAN 3）。" },
    { id: "gambler", label: "赌徒", short: "赌徒", defaultHp: 10, desc: "HP+2（初始 HP 10 / SAN 3），可强制逆转一次判定失败。" },
    { id: "clairvoyance", label: "澄明之眼", short: "澄明", defaultHp: 6, desc: "罗明专属：看穿当前异常弱点；可过 1d6(DC3) 隔墙透视邻房（SAN=0 失效）。" }
  ],

  // 调查员实时状态 / Buff 快捷预设（选单另含「自定义自填」项）
  presetStatusBuffs: [
    { label: "石化1层", kind: "debuff" },
    { label: "石化2层", kind: "debuff" },
    { label: "失声", kind: "debuff" },
    { label: "目眩", kind: "debuff" },
    { label: "缠缚", kind: "debuff" },
    { label: "苏打幻象", kind: "debuff" },
    { label: "免精神伤", kind: "buff" },
    { label: "攻击优势", kind: "buff" },
    { label: "赌徒已用", kind: "neutral" }
  ],

  // 《闻知读书卷》Lv.1 ~ Lv.5 权限表（每 3 EXP 升 1 阶）
  scrollLevels: [
    {
      level: 1,
      minExp: 0,
      title: "一阶借阅者",
      badge: "LV.1",
      summary: "可翻阅普通书；管理员附近违规将被警告或攻击；禁入 6F。"
    },
    {
      level: 2,
      minExp: 3,
      title: "二阶借阅者",
      badge: "LV.2",
      summary: "解锁特殊书籍阅读权；文献与线索调查更易获取额外情报。"
    },
    {
      level: 3,
      minExp: 6,
      title: "三阶借阅者",
      badge: "LV.3",
      summary: "对原生《图书生物》攻击与合书判定 DC-1；管理员放宽动静容忍度。"
    },
    {
      level: 4,
      minExp: 9,
      title: "四阶借阅者",
      badge: "LV.4 · 6F准入",
      summary: "解锁 6F 怪谈特藏区准入权，可乘升降梯或开 6F 封锁门。"
    },
    {
      level: 5,
      minExp: 12,
      title: "代理管理员",
      badge: "LV.5",
      summary: "BOSS 战每回合可令活化图书挡 1 伤；一阶段检索从 2/4 起步（满 15 EXP 赠静阅借书证）。"
    }
  ],

  // 全道具与钥匙图鉴（界面显示名精简无赘余）
  items: {
    item_twin_projector: {
      id: "item_twin_projector",
      name: "双生投影仪",
      shortName: "双生投影仪",
      category: "bound",
      isKey: false,
      lockedSlot: true,
      desc: "罗明随身携带的老式幻灯机，缺乏馆外活物幻灯片不可用于直接逃脱。"
    },

    key_5f: {
      id: "key_5f",
      name: "5F钥匙",
      shortName: "5F钥匙",
      category: "key",
      isKey: true,
      keyFloor: 5,
      isMasterKey: false,
      desc: "无声打开 5F 任意 1 扇上锁门，用后消耗。"
    },
    key_4f: {
      id: "key_4f",
      name: "4F钥匙",
      shortName: "4F钥匙",
      category: "key",
      isKey: true,
      keyFloor: 4,
      isMasterKey: false,
      desc: "无声打开 4F 任意 1 扇上锁门，用后消耗。"
    },
    key_3f: {
      id: "key_3f",
      name: "3F钥匙",
      shortName: "3F钥匙",
      category: "key",
      isKey: true,
      keyFloor: 3,
      isMasterKey: false,
      desc: "无声打开 3F 任意 1 扇上锁门，用后消耗。"
    },
    key_2f: {
      id: "key_2f",
      name: "2F钥匙",
      shortName: "2F钥匙",
      category: "key",
      isKey: true,
      keyFloor: 2,
      isMasterKey: false,
      desc: "无声打开 2F 任意 1 扇上锁门，用后消耗。"
    },
    key_1f: {
      id: "key_1f",
      name: "1F钥匙",
      shortName: "1F钥匙",
      category: "key",
      isKey: true,
      keyFloor: 1,
      isMasterKey: false,
      desc: "无声打开 1F 上锁门或封存箱，用后消耗。"
    },

    master_key_5f: {
      id: "master_key_5f",
      name: "5F万能钥匙",
      shortName: "5F万能钥",
      category: "key",
      isKey: true,
      keyFloor: 5,
      isMasterKey: true,
      desc: "无限次无声开启 5F 所有上锁门。"
    },
    master_key_4f: {
      id: "master_key_4f",
      name: "4F万能钥匙",
      shortName: "4F万能钥",
      category: "key",
      isKey: true,
      keyFloor: 4,
      isMasterKey: true,
      desc: "无限次无声开启 4F 所有上锁门。"
    },
    master_key_3f: {
      id: "master_key_3f",
      name: "3F万能钥匙",
      shortName: "3F万能钥",
      category: "key",
      isKey: true,
      keyFloor: 3,
      isMasterKey: true,
      desc: "无限次无声开启 3F 所有上锁门。"
    },
    master_key_2f: {
      id: "master_key_2f",
      name: "2F万能钥匙",
      shortName: "2F万能钥",
      category: "key",
      isKey: true,
      keyFloor: 2,
      isMasterKey: true,
      desc: "无限次无声开启 2F 所有上锁门。"
    },
    master_key_1f: {
      id: "master_key_1f",
      name: "1F万能钥匙",
      shortName: "1F万能钥",
      category: "key",
      isKey: true,
      keyFloor: 1,
      isMasterKey: true,
      desc: "无限次无声开启 1F 所有上锁门。"
    },

    item_chenpi_tea: {
      id: "item_chenpi_tea",
      name: "陈皮热茶",
      shortName: "陈皮热茶",
      category: "consumable",
      isKey: false,
      desc: "恢复单人 3 HP。"
    },
    item_mint_tablet: {
      id: "item_mint_tablet",
      name: "防蠹薄荷香片",
      shortName: "薄荷香片",
      category: "consumable",
      isKey: false,
      desc: "恢复单人 1 SAN。"
    },
    item_blood_bookmark: {
      id: "item_blood_bookmark",
      name: "止血宣纸书签",
      shortName: "止血书签",
      category: "consumable",
      isKey: false,
      desc: "令濒死队友直接以 2 HP 苏醒（免急救检定）。"
    },
    item_crowbar: {
      id: "item_crowbar",
      name: "破障短撬棍",
      shortName: "短撬棍",
      category: "tool",
      isKey: false,
      desc: "强拆锁门（DC=4 优势）或单次近战+1，用后报废。"
    },

    item_sunny_soda: {
      id: "item_sunny_soda",
      name: "晴天苏打",
      shortName: "晴天苏打",
      category: "relic",
      isKey: false,
      desc: "全队恢复 2 SAN 且本回合免精神伤；2 轮内提及挚爱将停动 1 回合。"
    },
    item_magic_eraser: {
      id: "item_magic_eraser",
      name: "半块万能橡皮",
      shortName: "万能橡皮",
      category: "relic",
      isKey: false,
      canEraseLock: true,
      desc: "无声擦除任意 1 道门锁，或解除 1 人缠缚/石化。"
    },
    item_mustard_page: {
      id: "item_mustard_page",
      name: "芥子手账残页",
      shortName: "芥子残页",
      category: "relic",
      isKey: false,
      desc: "秒杀 1 只普通《图书生物》（对原体与 BOSS 造成 1 次硬直）。"
    },
    item_night_feather: {
      id: "item_night_feather",
      name: "夜啼黑羽",
      shortName: "夜啼黑羽",
      category: "relic",
      isKey: false,
      desc: "被动：调整站位时可免费顺带移动另 1 名队友。"
    },
    item_cochineal: {
      id: "item_cochineal",
      name: "封存的胭脂虫",
      shortName: "胭脂虫",
      category: "relic",
      isKey: false,
      desc: "恢复单人 4 HP，或用于外貌伪装。"
    },
    item_echo_conch: {
      id: "item_echo_conch",
      name: "留声海螺",
      shortName: "留声海螺",
      category: "relic",
      isKey: false,
      desc: "全队所有角色恢复 1 SAN。"
    },
    item_quiet_card: {
      id: "item_quiet_card",
      name: "静阅借书证",
      shortName: "静阅借书证",
      category: "relic",
      isKey: false,
      desc: "打断敌方当回合技能，并令全队恢复 1 SAN。"
    }
  },

  getGenericLootOptionsForFloor(floorNum) {
    const f = [5, 4, 3, 2, 1].includes(floorNum) ? floorNum : 5;
    return [
      { id: "none", label: "— 无 —" },
      { id: `key_${f}f`, label: `🔑 ${f}F钥匙` },
      { id: `master_key_${f}f`, label: `🗝️ ${f}F万能钥匙` },
      { id: "item_chenpi_tea", label: "🍵 陈皮热茶" },
      { id: "item_mint_tablet", label: "🌿 防蠹薄荷香片" },
      { id: "item_blood_bookmark", label: "🔖 止血宣纸书签" },
      { id: "item_crowbar", label: "🔧 破障短撬棍" },
      { id: "item_magic_eraser", label: "🧼 半块万能橡皮" },
      { id: "item_mustard_page", label: "📄 芥子手账残页" },
      { id: "item_sunny_soda", label: "🫧 晴天苏打" }
    ];
  }
};
