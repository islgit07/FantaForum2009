/**
 * 【纯数据配置层 02】全馆怪物、梦境原体与六层终局 BOSS 图鉴
 * 核心隔离规则：
 * - `isGenericPool: true`  => 允许进入房间通用随机刷怪池与 DM 通用怪手选池（配合 "none" 无怪物选项）。
 * - `isGenericPool: false` => 专门事件房间绑定怪 / 中立规则神 / 终局 BOSS，严禁在普通房间随机刷出！
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.config.monsters = {
  // ==========================================
  // A. 允许在普通房间刷出的【通用怪物池】(isGenericPool: true)
  // ==========================================
  mob_living_books: {
    id: "mob_living_books",
    name: "《活化图书》群",
    weakenedName: "《活化图书》群 (Lv.3压制)",
    category: "原生图书生物",
    isGenericPool: true,
    genericFloors: [4, 3, 2, 1],
    maxHp: 4,
    weakenedMaxHp: 4,
    attackTarget: "前排 1~2 号位",
    skills: "【书页夹击】每回合夹击 1~2 号位，目标投 1d6 (DC=4)，失败 HP-2。",
    solution: "打空 4 HP 合拢归位 (+1 EXP，严禁火烧以免引来管理员)；因飞行缓慢，非死胡同可直接退往相邻已开房间免检定无伤甩脱。",
    weakenedRule: "《闻知读书卷》达 Lv.3 时，对其攻击与合书归位检定享 DC-1。",
    clairvoyanceIntel: "群体共用 4 HP，仅威胁前排 1~2 号位；飞行迟缓，不愿缠斗可直接退往邻房无伤脱离，切忌用火毁书触犯馆规。"
  },

  mob_sculptor_1: {
    id: "mob_sculptor_1",
    name: "《图书生物·雕塑家》(1只)",
    weakenedName: "《雕塑家》(已锁石头书)",
    category: "原生图书生物",
    isGenericPool: true,
    genericFloors: [3, 2],
    maxHp: 6,
    weakenedMaxHp: 1,
    attackTarget: "锁定 1 号位",
    skills: "【目视雕琢】每回合锁定 1 号位雕刻，目标投 1d6 (DC=5) 闪避视线；失败叠 1 层【石化】(1层检定劣势，2层无法行动)。",
    solution: "正面打空 6 HP (+1 EXP)；或派人执行 d.自定义指令 寻找并合上空中漂浮的【石头书】(DC=4) 直接秒解并解除石化 (+1 EXP)。",
    weakenedRule: "定位空中漂浮的媒介石头书后，合书检定通过即可一击消散。",
    clairvoyanceIntel: "单只 6 HP，持续凝视 1 号位叠加石化；核心弱点为半空悬浮的【石头书】，派人合上石头书 (DC=4) 即可瞬间秒解。"
  },

  mob_sculptor_2: {
    id: "mob_sculptor_2",
    name: "《图书生物·雕塑家》(2只)",
    weakenedName: "《雕塑家》双体 (已锁石头书)",
    category: "原生图书生物",
    isGenericPool: true,
    genericFloors: [3],
    maxHp: 12,
    weakenedMaxHp: 2,
    attackTarget: "锁定前排 1~2 号位",
    skills: "【双重视线雕琢】两尊泥塑同时雕琢前排，目标投 1d6 (DC=5)，失败快速叠加【石化】层数。",
    solution: "硬拼极易被石化控死，强烈建议分派两人直接搜寻并合上两本漂浮的【石头书】(DC=4) 快速清场 (+1 EXP)，或果断后撤。",
    weakenedRule: "优先合拢空中石头书可绕过厚血条直接瓦解。",
    clairvoyanceIntel: "两尊雕塑合计 12 HP，正面对砍石化风险极高；半空飘着两本媒介石头书，分头合书或撤离方为上策。"
  },

  mob_sculptor_3: {
    id: "mob_sculptor_3",
    name: "《雕塑家》群 (3只·超限高危!)",
    weakenedName: "《雕塑家》群 (3只·必须撤退)",
    category: "超限警戒群",
    isGenericPool: true,
    genericFloors: [3],
    maxHp: 18,
    weakenedMaxHp: 18,
    attackTarget: "前中排全覆盖石化",
    skills: "【超限石化力场】三尊雕塑封死视线，强留将在两回合内令前排全员石化。",
    solution: "【模组铁律提示】数量已达 3 只上限，不可力敌！请立即下令全队撤往相邻安全房间规避。",
    weakenedRule: "数量超限，常规手段无法安全清场，撤退即为唯一正解。",
    clairvoyanceIntel: "警报！室内足有 3 尊雕塑家同时运作，视线死角全无，强打必遭团灭级石化，必须立刻带队撤出房间！"
  },

  mob_head_swapper: {
    id: "mob_head_swapper",
    name: "《改头换面》拟态石膏像",
    weakenedName: "《改头换面》(外壳破碎暴露)",
    category: "公共联动怪",
    isGenericPool: true,
    genericFloors: [3, 2],
    maxHp: 5,
    weakenedMaxHp: 3,
    attackTarget: "专袭末号位(最后排)",
    skills: "【换头扑杀】蛀空石膏头内的带牙眼球肉块操控无头塑像绕后，专挑队伍最末尾（末号位）角色偷袭，投 1d6 (DC=4)，失败 HP-2。",
    solution: "先打掉 2 点石膏外壳暴露内部 3 HP 软体核心；切换至【外壳破碎态】后全队对其攻击自动获得【优势】，击杀 +1 EXP（注意保护末号位罗明！）。",
    weakenedRule: "2 点石膏头壳已击碎，内部 3 HP 肉块暴露，全队攻击自动获【优势】(2d6取高)。",
    clairvoyanceIntel: "看穿石膏头颅内部藏着试图夺取活人头颅的软体肉块，且专门绕后偷袭末号位！先敲碎 2 HP 外壳即可令全队获得攻击优势。"
  },

  // ==========================================
  // B. 专门事件房绑定怪 / 中立规则神 / BOSS (isGenericPool: false · 严禁通用泛刷！)
  // ==========================================
  npc_librarian: {
    id: "npc_librarian",
    name: "《图书管理员》(中立执法神)",
    weakenedName: "《图书管理员》(Lv.3+宽容态)",
    category: "馆内规则化身 · 专属驻守",
    isGenericPool: false,
    genericFloors: [],
    maxHp: 99,
    weakenedMaxHp: 99,
    attackTarget: "违规喧哗/毁书/砸门者",
    skills: "馆内绝对不死。未满 Lv.3 违规时：初犯【静音警告】瞬移身后令目标 SAN-1 并取消行动；再犯或毁书【强制收容】直接造成 4 HP 伤害击飞出门。",
    solution: "守规矩绝不主动攻击；可礼貌搭话询问寻路规则。若误触敌对，立即摆回散落书籍诚恳认错即可平息；满 Lv.4 后核验放行 6F。",
    weakenedRule: "小队读书卷已达 Lv.3+，管理员放宽对常规战斗与开锁声响的容忍度。",
    clairvoyanceIntel: "不可力敌的图书馆规则化身（无限 HP）。只要保持安静、爱护书籍便完全中立安全；升至 Lv.4 即可请其放行进入 6 楼。"
  },

  mob_cartographer: {
    id: "mob_cartographer",
    name: "《图书生物·测绘家》",
    weakenedName: "《测绘家》(地图册已合拢)",
    category: "专属事件机制怪 (绑定2F舆图室)",
    isGenericPool: false,
    genericFloors: [],
    maxHp: 3,
    weakenedMaxHp: 0,
    attackTarget: "无攻击性 (干扰2F导览台)",
    skills: "【地形篡改】完全不会攻击玩家；但只要它在场未清除，2F【索书导览台】屏幕持续乱码无法锚定地图。",
    solution: "派任意角色上前执行 d.自定义指令 合上其身旁摊开的地图册 (DC=3 或非战斗直接成功)，测绘家即刻消散，2F 导览台恢复正常 (+1 EXP)。",
    weakenedRule: "地图册已合拢，2F 地形篡改干扰已解除。",
    clairvoyanceIntel: "毫无攻击性的书生虚影 (HP 3)，正是它在篡改 2 楼地形导致导览台乱码；直接走过去合拢旁边的地图册即可解除。"
  },

  mob_dead_corps: {
    id: "mob_dead_corps",
    name: "《图书生物·死兵团》(红黑双阵营)",
    weakenedName: "《死兵团》(领队兵书暴露)",
    category: "专属事件怪 (绑定2F古战史室)",
    isGenericPool: false,
    genericFloors: [],
    maxHp: 12,
    weakenedMaxHp: 4,
    attackTarget: "两军互砍 / 流矢波及1号位",
    skills: "【两军混战】红甲(6 HP)与黑甲(6 HP)每回合互砍各扣 1 HP；流矢顺带波及小队 1 号位，投 1d6 (DC=4)，失败 HP-1。",
    solution: "无需傻傻硬砍 12 HP！趁两军混战执行 d.自定义指令 潜行绕后合上双方领队手中的媒介兵书 (DC=4)，一举清场并获双倍经验 (+2 EXP)。",
    weakenedRule: "两军持续互耗残血，绕后合上双方领队兵书即可瞬间全清。",
    clairvoyanceIntel: "红黑两支古代死兵各 6 HP 且每回合互砍掉血，仅流矢波及 1 号位；双方领队腰间各携媒介兵书，潜行合书 (DC=4) 可直接清场拿 +2 EXP。"
  },

  elite_night_owl: {
    id: "elite_night_owl",
    name: "【食忆夜枭】(0阶狂暴原体)",
    weakenedName: "《不眠啼鸟》(空想规则态)",
    category: "梦境原体精英 (绑定4F医学图谱室)",
    isGenericPool: false,
    genericFloors: [],
    linkedShardId: "shard_4f_bird",
    maxHp: 9,
    weakenedMaxHp: 1,
    attackTarget: "随机 2 名角色 (双伤HP/SAN)",
    skills: "【原生狂暴·剥忆夜啼】无头黑翼肉块每回合锁定 2 名角色投 1d6 (DC=5)，失败者 HP-1 且 SAN-1。",
    solution: "拾取并诵读房内《不眠啼鸟》目录残页 (+1 EXP) 切换至【空想规则态】：任意角色捂紧双耳拒不回应，或说出心中最深的一件遗憾往事，啼鸟即刻消散并掉落【夜啼黑羽】。",
    weakenedRule: "【空想规则已注入】坍缩为唯美黑翼剪影，受“仅回应失眠遗憾者”束缚——捂耳不理或坦白一件遗憾即可无伤化解，掉落【夜啼黑羽】。",
    clairvoyanceIntel: "狂暴态高达 9 HP 且每回合双目标伤血扣 SAN，强攻极亏！室内散落着《不眠啼鸟》目录残页，先读残页套上空想规则，再捂耳拒听或倾诉遗憾即可直接化解。"
  },

  elite_red_lines: {
    id: "elite_red_lines",
    name: "【散碎红线】(0阶渗漏体)",
    weakenedName: "《“巴拉巴拉君”》(1阶封存态)",
    category: "梦境原体精英 (绑定3F少儿专架)",
    isGenericPool: false,
    genericFloors: [],
    linkedShardId: "shard_3f_bala",
    maxHp: 99,
    weakenedMaxHp: 1,
    attackTarget: "前排 1~2 号位眼球",
    skills: "【原生狂暴·视界拼合】无实体红蜡笔残肢，常规物理攻击无效！每回合穿刺 1~2 号位眼球，投 1d6 (DC=5)，失败 HP-2 且下回合检定劣势。",
    solution: "阅读房内《巴拉巴拉君》封存残页 (+1 EXP) 切换至【1阶封存态】：全队执行 a.调整站位 交错错开视线，或低头死盯鞋尖近处 / 闭眼搭肩即可无伤通过。",
    weakenedRule: "【1阶认知封存已生效】获知其必须借远近视线重合拼合之弱点——全队换位打乱视线或死盯脚尖近处即可无伤失效化。",
    clairvoyanceIntel: "无实体视觉污染，刀剑枪械完全无效！书架下压着封存残页，只要全队错开远近焦距、低头盯死脚尖近处或闭眼搭肩前行即可破解。"
  },

  elite_face_ulcer: {
    id: "elite_face_ulcer",
    name: "【啃面红疽】(0阶狂暴原体)",
    weakenedName: "《胭脂虫》(空想规则态)",
    category: "梦境原体精英 (绑定3F油画修复室)",
    isGenericPool: false,
    genericFloors: [],
    linkedShardId: "shard_3f_bug",
    maxHp: 10,
    weakenedMaxHp: 5,
    attackTarget: "1号位 或 全场SAN最低者",
    skills: "【原生狂暴·啃食容貌】10 HP 且硬壳高甲（普通攻击仅自然骰出 6 可扣血）；每回合扑咬目标投 1d6 (DC=4)，失败 HP-2 且母虫回 1 HP。",
    solution: "阅读全身镜旁《胭脂虫》残页 (+1 EXP) 震碎硬壳切入【空想规则态】(HP降至5)；全队当面高调自夸美貌或互吹队友颜值断绝自卑条件，母虫即刻萎缩为道具【封存的胭脂虫】。",
    weakenedRule: "【空想规则已注入】硬壳碎裂 HP 降至 5，且焊死“未经自卑者许愿不得啃食”限制——全队高调自夸/互夸颜值即可直接将其萎缩收容为【封存的胭脂虫】(HP+4)。",
    clairvoyanceIntel: "甲壳极硬（非自然 6 不破防）且吸血续航；镜框旁夹着《胭脂虫》残页，诵读破甲后全员高调自恋夸赞或互吹容貌，即可令其失去寄生条件直接收容。"
  },

  elite_voice_leech: {
    id: "elite_voice_leech",
    name: "【窃声软蛭】(0阶狂暴原体)",
    weakenedName: "《留声海螺》(待补完空想态)",
    category: "梦境原体精英 (绑定2F地方志库)",
    isGenericPool: false,
    genericFloors: [],
    linkedShardId: "shard_2f_conch",
    maxHp: 8,
    weakenedMaxHp: 1,
    attackTarget: "诱导应答并夺走嗓音",
    skills: "【原生狂暴·伪声夺喉】模仿熟人呼救，目标投 1d6 (DC=4)，失败陷入【失声】(禁言、禁执行 c.给予决心，且每回合窒息 HP-1)。",
    solution: "阅读桌上写了一半的草稿《留声海螺》(+1 EXP)，由任意角色执行 d.自定义指令 现场动笔补完两句温和无害的规则结尾，软蛭当场钙化为决战群体回 SAN 奇物【留声海螺】。",
    weakenedRule: "【半成品草稿已展开】只需动笔替《留声海螺》补上最后两句温和结尾，即可令软蛭彻底钙化为决战道具【留声海螺】(全队回1 SAN)，并解除全员失声。",
    clairvoyanceIntel: "8 HP 软体原体，会伪装亲友声音诱人应答致失声窒息；桌上留有程爱未写完的《留声海螺》草稿，动笔补上温暖无害的结尾即可将其直接转化为决战回 SAN 奇物。"
  },

  boss_yumeng: {
    id: "boss_yumeng",
    name: "一阶段：【宇梦妖花】(0阶无敌原体)",
    weakenedName: "二阶段：【下丘脑恶魔】(1阶实体封印态)",
    category: "6F 终局双阶段 BOSS",
    isGenericPool: false,
    genericFloors: [],
    isBoss: true,
    maxHp: 14,
    weakenedMaxHp: 14,
    attackTarget: "检索书堆者 / SAN最低3人 / 前排1~3号位",
    skills: "【一阶段(检索满4/4前物理无敌)】每回合 1d2：①幻梦如真(SAN最低3人投DC=5，败者HP-1/SAN-1且中断检索)；②墨蕊重击(前排1d3人投DC=5，败者HP-3)。",
    solution: "一阶段派人在散落废稿中检索《下丘脑恶魔》原稿(DC=4，满 4/4 进度念出转二阶段；Lv.5自带2点，3F渗墨门自带1点)。二阶段实体化(14 HP)，严禁物理破坏程爱大脑，清空 HP 即可休眠回收！",
    weakenedRule: "【二阶段·1阶封存态(14 HP)】可正常受击扣血！每回合 1d4：①饲惧黑影(扑SAN最低者DC=4扣SAN回2HP)；②恶魔逼近(2点伤害或拉开可断)；③苍白缠缚(前排1d2人DC=4劣势)；④恐惧脑波(全员DC=3，若无人掉SAN或有人做荒诞无惧举动则BOSS卡壳，下轮全队攻击获【优势】！)。",
    clairvoyanceIntel: "一阶段半梦半实物理无效，中央黑蕊正是程爱躯体（严禁伤脑以免梦次元决堤！），须在废稿中凑满 4 点检索进度念出《下丘脑恶魔》原稿；二阶段(14 HP)无战术智力，只要扛住脑波不掉 SAN 或当面做出违背恐惧常理的举动，它就会卡壳令全队下回合获攻击优势！"
  }
};
