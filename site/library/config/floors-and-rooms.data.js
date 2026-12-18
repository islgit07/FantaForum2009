/**
 * 【纯数据配置层 04】0F表界序幕 + 1F~6F 里界楼层定义、房间池与通用刷怪权重表
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.config.dungeon = {
  floorOrder: [6, 5, 4, 3, 2, 1, 0],

  floors: {
    // 0F：序幕 · 仙江区表界
    0: {
      floor: 0,
      code: "PROLOGUE_0F",
      callNumber: "SURFACE // 仙江区表界",
      name: "0F 仙江区表界",
      realm: "surface",
      threat: "表界整备",
      fixedLayout: true,
      gridCols: 3,
      gridRows: 1,
      roomQuota: 3,
      genericMonsterWeights: [{ id: "none", weight: 100 }],
      fixedRooms: [
        {
          templateId: "r0_meetup",
          name: "自选碰头点",
          role: "entry",
          uniquePerFloor: true,
          gx: 0,
          gy: 0,
          sensoryType: "normal",
          desc: "2009年冬，闻山市仙江区。接下委托的参战干员在此碰头，由楼友支招决定见面场所后，前往【程爱故居】与【表界闻知图书馆】。",
          dmNotes: "序幕享无限次【强制指令】，可分头行动。"
        },
        {
          templateId: "r0_home",
          name: "程爱故居",
          role: "normal",
          uniquePerFloor: true,
          gx: 1,
          gy: 0,
          sensoryType: "normal",
          desc: "闻山湖港—江潞滩老式公寓。满地稿纸、红牛罐与脑瘤手术单。搜查可得《羽花鸟》长篇、程爱的情报部职员卡（罗明首次得知），高难调查可察觉屋内无罗明生活痕迹；询问罗明获知失联经过与皮埃罗异化原委，随后罗明入队排末号位。",
          dmNotes: "离开前罗明携《双生投影仪》与【澄明之眼】入驻末号位。"
        },
        {
          templateId: "r0_library_hq",
          name: "地下情报据点",
          role: "stairs_down",
          uniquePerFloor: true,
          gx: 2,
          gy: 0,
          sensoryType: "portal",
          desc: "表界图书馆地下档案室据点，BREAKER、塞伊拉值班，萧芷晗在场。对暗号【什么长】（答【玉米肠】即过）。获知馆规常识、收缴读书卷与 6F 剧变委托。可选 RP 自带读书卷奖【强制指令】，整备后推门入里界 5F。",
          dmNotes: "进入 5F 后自动切为里界暗色皮肤，强制指令转为共享有限次数。"
        }
      ],
      chatroomPool: [],
      randomRoomPool: []
    },

    // 6F：怪谈类特藏区
    6: {
      floor: 6,
      code: "FLOOR_06",
      callNumber: "CLASS Z // 怪谈特藏禁区",
      name: "6F 怪谈特藏区",
      realm: "abyss",
      threat: "终局决战",
      fixedLayout: true,
      gridCols: 3,
      gridRows: 1,
      roomQuota: 3,
      genericMonsterWeights: [{ id: "none", weight: 100 }],
      fixedRooms: [
        {
          templateId: "r6_entry",
          name: "6F特藏室入口",
          role: "entry",
          uniquePerFloor: true,
          gx: 0,
          gy: 0,
          sensoryType: "elite_shard",
          fixedDiaryId: "diary_5",
          desc: "升降梯与 5F 封锁门汇合处（需 Lv.4）。书架如蜡融化，地面遗落【程爱手记⑤《致推门而入的你》】，明确一阶段找原稿、二阶段严禁伤及程爱大脑的铁律。",
          dmNotes: "拾取手记⑤ (+1 EXP)，双线汇合。"
        },
        {
          templateId: "r6_corridor",
          name: "散稿书海长廊",
          role: "normal",
          uniquePerFloor: true,
          gx: 1,
          gy: 0,
          sensoryType: "boss",
          desc: "遍地散落《二十一世纪怪谈目录》废稿。推开深处大门前的最后整备格，可调整队列、分配恢复品与【留声海螺】。",
          dmNotes: "Lv.5 开战享 2/4 检索进度与每回合活化图书挡 1 伤。"
        },
        {
          templateId: "r6_boss",
          name: "无光深处",
          role: "boss",
          uniquePerFloor: true,
          gx: 2,
          gy: 0,
          boundMonsterId: "boss_yumeng",
          sensoryType: "boss",
          desc: "【宇梦妖花】盘踞于此，中央黑蕊（程爱躯体）伏地疾书。一阶段物理无敌，集满 4 点检索进度念出《下丘脑恶魔》原稿转二阶段；二阶段清空 HP 休眠回收，前往 1F 正门脱出。",
          dmNotes: "若物理破坏宿主大脑，直接触发【结局C：幻梦决堤】。"
        }
      ],
      chatroomPool: [],
      randomRoomPool: []
    },

    // 5F：政法·哲学·宗教区（6房 · 紧凑 4x3 网格）
    5: {
      floor: 5,
      code: "FLOOR_05",
      callNumber: "CLASS B/D/F // 政法哲学宗教",
      name: "5F 政法·哲学区",
      realm: "abyss",
      threat: "安全引导",
      fixedLayout: false,
      gridCols: 4,
      gridRows: 3,
      roomQuota: 6,
      genericMonsterWeights: [{ id: "none", weight: 100 }],
      fixedRooms: [
        {
          templateId: "r5_entry",
          name: "5F门厅",
          role: "entry",
          uniquePerFloor: true,
          boundMonsterId: "npc_librarian",
          sensoryType: "normal",
          desc: "里界入场点。头顶为 6F 封锁铁门（Lv.4 准入）；墙挂【消防安全疏散图】标出导览台方位；中立《图书管理员》驻守于此。",
          dmNotes: "引导下楼升 Lv.4 与前往导览台拿钥匙。"
        },
        {
          templateId: "r5_guide",
          name: "5F索书导览台",
          role: "guide_desk",
          uniquePerFloor: true,
          fixedDiaryId: "diary_1",
          guaranteesKey: true,
          sensoryType: "guide_desk",
          desc: "锁定 5F 地图并开启升降梯；固定获得【程爱手记①】(+1 EXP)、保底【5F钥匙】，合上桌上乱翻异变书再 +1 EXP。",
          dmNotes: "激活后揭开本层全通路与下楼房方位。"
        },
        {
          templateId: "r5_stairs",
          name: "深红书脊房",
          role: "stairs_down",
          targetFloor: 4,
          uniquePerFloor: true,
          sensoryType: "stairs_down",
          desc: "整屋深红色硬壳书脊旧法典，书架暗门通往 4F。",
          dmNotes: "下往 4F 楼梯间。"
        }
      ],
      chatroomPool: [
        {
          templateId: "r5_chat_law",
          name: "法理判牍室",
          role: "chatroom",
          puzzleId: "chat_5f_law",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "捕获《信息高速路》信号，桌上摆着金、银、铅三木匣与真假证词题，可发往【公共聊天室】求助。",
          dmNotes: "答对【银匣】：+1 EXP、强制指令+1、防蠹薄荷香片。"
        },
        {
          templateId: "r5_chat_game",
          name: "博弈契约室",
          role: "chatroom",
          puzzleId: "chat_5f_game",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "捕获拨号信号，天平压着 100 枚古铜币与三商人分币博弈题，可连线【公共聊天室】求助。",
          dmNotes: "答对【98枚(98:0:2)】：+1 EXP、强制指令+1、陈皮热茶。"
        }
      ],
      randomRoomPool: [
        {
          templateId: "r5_philo",
          name: "哲学阅览室",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "normal",
          desc: "翻阅特殊藏书 +1 EXP；墙角《哲思》涂鸦无视即可无伤。",
          dmNotes: "阅读归位 +1 EXP。"
        },
        {
          templateId: "r5_pantry",
          name: "员工茶水间",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "supply",
          desc: "电热开水器仍在保温，稳定留有陈皮热茶或薄荷香片。",
          dmNotes: "安全补给点。"
        },
        {
          templateId: "r5_religion",
          name: "宗教典籍室",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "normal",
          desc: "查阅梦境寄生手札可获知原体畏惧规则定义的线索并 +1 EXP。",
          dmNotes: "查阅手札 +1 EXP。"
        },
        {
          templateId: "r5_archive",
          name: "旧法案档案室",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "supply",
          desc: "铁皮文件柜半掩，高概率搜出止血宣纸书签或本层钥匙。",
          dmNotes: "物资探索点。"
        }
      ]
    },

    // 4F：文化·科学·医药区（7房 · 紧凑 4x3 网格）
    4: {
      floor: 4,
      code: "FLOOR_04",
      callNumber: "CLASS G/N/R // 文化科学医药",
      name: "4F 文化·科学·医药区",
      realm: "abyss",
      threat: "轻度威胁",
      fixedLayout: false,
      gridCols: 4,
      gridRows: 3,
      roomQuota: 7,
      genericMonsterWeights: [
        { id: "none", weight: 55 },
        { id: "mob_living_books", weight: 45 }
      ],
      fixedRooms: [
        {
          templateId: "r4_entry",
          name: "4F楼梯间",
          role: "entry",
          uniquePerFloor: true,
          sensoryType: "normal",
          desc: "承接 5F 下行阶梯，墙面疏散图标出 4F 索书导览台坐标。",
          dmNotes: "本层起点。"
        },
        {
          templateId: "r4_guide",
          name: "4F索书导览台",
          role: "guide_desk",
          uniquePerFloor: true,
          fixedDiaryId: "diary_2",
          guaranteesKey: true,
          sensoryType: "guide_desk",
          desc: "锚定 4F 地图并开启升降梯；固定获得【程爱手记②】(+1 EXP) 与保底【4F钥匙】。",
          dmNotes: "手记②提示用目录残页削弱原体。"
        },
        {
          templateId: "r4_medical_elite",
          name: "医学图谱室",
          role: "elite_shard",
          uniquePerFloor: true,
          boundMonsterId: "elite_night_owl",
          fixedShardId: "shard_4f_bird",
          sensoryType: "elite_shard",
          desc: "天花板盘踞【食忆夜枭】，解剖台散落《不眠啼鸟》目录残页。",
          dmNotes: "读残页(+1 EXP)切空想态，捂耳或说出遗憾即可化解，掉【夜啼黑羽】。"
        },
        {
          templateId: "r4_stairs",
          name: "群青书脊房",
          role: "stairs_down",
          targetFloor: 3,
          uniquePerFloor: true,
          sensoryType: "stairs_down",
          desc: "整排群青色书脊自然科学丛书，后藏下 3F 楼梯。",
          dmNotes: "下往 3F 楼梯间。"
        }
      ],
      chatroomPool: [
        {
          templateId: "r4_chat_acoustics",
          name: "声学资料室",
          role: "chatroom",
          puzzleId: "chat_4f_acoustics",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "《“乐谱”》书页旁锁着 4 位科学常数密码仪（直视检定失败 SAN-1），可发往【公共聊天室】破译。",
          dmNotes: "密码【2622】：+1 EXP、强制指令+1、陈皮热茶，并标出群青书脊房！"
        },
        {
          templateId: "r4_chat_math",
          name: "数论演算室",
          role: "chatroom",
          puzzleId: "chat_4f_math",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "黑板留有“消失的一元钱”算术诡辩题，可连线【公共聊天室】破解。",
          dmNotes: "指出偷换概念即过：+1 EXP、强制指令+1、防蠹薄荷香片。"
        },
        {
          templateId: "r4_chat_anatomy",
          name: "人体标本室",
          role: "chatroom",
          puzzleId: "chat_4f_anatomy",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "解剖柜附三道生理常识是非密码锁，可发往【公共聊天室】求助。",
          dmNotes: "密码【011】：+1 EXP、强制指令+1、止血宣纸书签。"
        }
      ],
      randomRoomPool: [
        {
          templateId: "r4_popsci",
          name: "科普藏书室",
          role: "normal",
          uniquePerFloor: false,
          defaultGenericMonster: "mob_living_books",
          sensoryType: "native_mob",
          desc: "书架间盘旋《活化图书》群，打空归位 +1 EXP，亦可退往邻房甩脱。",
          dmNotes: "常规战斗点。"
        },
        {
          templateId: "r4_sports",
          name: "体育器材室",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "supply",
          desc: "存放旧护具与球棒，可搜寻【破障短撬棍】或恢复品。",
          dmNotes: "工具补给房。"
        },
        {
          templateId: "r4_chute",
          name: "图书分拣滑槽",
          role: "portal",
          portalTargetFloor: 3,
          portalType: "chute",
          uniquePerFloor: true,
          sensoryType: "portal",
          desc: "不锈钢传书滑道，钻入可单向滑落至 3F 随机房间。",
          dmNotes: "单向跨层捷径至 3F。"
        },
        {
          templateId: "r4_astronomy",
          name: "天文星象室",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "normal",
          desc: "联动《热恋卫星》，拔断老电视天线可无伤获 +1 EXP 与防蠹薄荷香片。",
          dmNotes: "轻度互动房。"
        },
        {
          templateId: "r4_psych",
          name: "心理测试归档室",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "supply",
          desc: "散落《罗夏花》墨迹卡与精神病院旧剪报，高概率产出恢复品或钥匙。",
          dmNotes: "背景线索补给房。"
        }
      ]
    },

    // 3F：文学·艺术·共鸣区（8房 · 紧凑 4x3 网格）
    3: {
      floor: 3,
      code: "FLOOR_03",
      callNumber: "CLASS H/I/J // 语言文学艺术",
      name: "3F 文学·艺术区",
      realm: "abyss",
      threat: "中度威胁 · 共鸣层",
      fixedLayout: false,
      gridCols: 4,
      gridRows: 3,
      roomQuota: 8,
      genericMonsterWeights: [
        { id: "none", weight: 46 },
        { id: "mob_sculptor_1", weight: 20 },
        { id: "mob_sculptor_2", weight: 10 },
        { id: "mob_sculptor_3", weight: 5 },
        { id: "mob_head_swapper", weight: 10 },
        { id: "mob_living_books", weight: 9 }
      ],
      fixedRooms: [
        {
          templateId: "r3_entry",
          name: "3F楼梯间",
          role: "entry",
          uniquePerFloor: true,
          sensoryType: "normal",
          desc: "承接 4F 下行楼梯，弥漫红蜡笔与油墨气味，疏散图标出 3F 导览台。",
          dmNotes: "程爱共鸣层起点。"
        },
        {
          templateId: "r3_guide",
          name: "3F索书导览台",
          role: "guide_desk",
          uniquePerFloor: true,
          fixedDiaryId: "diary_3",
          guaranteesKey: true,
          sensoryType: "guide_desk",
          desc: "锚定 3F 地图并开启升降梯；固定获得【程爱手记③】(+1 EXP) 与保底【3F钥匙】。",
          dmNotes: "手记③呼应本层《胭脂虫》。"
        },
        {
          templateId: "r3_children_elite",
          name: "少儿奇幻专架",
          role: "elite_shard",
          uniquePerFloor: true,
          boundMonsterId: "elite_red_lines",
          fixedShardId: "shard_3f_bala",
          sensoryType: "elite_shard",
          desc: "可见程爱出道作《羽花鸟》；墙面附着无实体【散碎红线】，架下压着《“巴拉巴拉君”》残页。",
          dmNotes: "读残页(+1 EXP)后交错换位或低头盯鞋尖即可无伤通过。"
        },
        {
          templateId: "r3_stairs",
          name: "明黄书脊房",
          role: "stairs_down",
          targetFloor: 2,
          uniquePerFloor: true,
          sensoryType: "stairs_down",
          desc: "整屋明黄色书脊诗集，藏有下 2F 楼梯，摊开《远离死亡的地方》：可直接下楼；若进荷花淀休整则全队回满 SAN（离开投 DC3，败者-1HP）。",
          dmNotes: "战略回满 SAN 休整点。"
        }
      ],
      chatroomPool: [
        {
          templateId: "r3_chat_riddle",
          name: "字谜校勘室",
          role: "chatroom",
          puzzleId: "chat_3f_riddle",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "活字字模锁贴着拆字谜条，可发往【公共聊天室】求助。",
          dmNotes: "谜底【秋】：+1 EXP、强制指令+1、半块万能橡皮。"
        },
        {
          templateId: "r3_chat_alibi",
          name: "外文译稿室",
          role: "chatroom",
          puzzleId: "chat_3f_alibi",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "密室磁带录音机刑侦破绽题，可发往【公共聊天室】求助。",
          dmNotes: "谜底【死人无法倒带】：+1 EXP、强制指令+1、半块万能橡皮。"
        }
      ],
      randomRoomPool: [
        {
          templateId: "r3_sculpture",
          name: "石膏雕塑展厅",
          role: "normal",
          uniquePerFloor: false,
          roomMonsterWeights: [
            { id: "mob_sculptor_1", weight: 45 },
            { id: "mob_sculptor_2", weight: 25 },
            { id: "mob_sculptor_3", weight: 15 },
            { id: "mob_head_swapper", weight: 15 }
          ],
          sensoryType: "native_mob",
          desc: "徘徊《雕塑家》（合上漂浮石头书 DC4 秒解；若达 3 只必须撤退）或低概率《改头换面》。",
          dmNotes: "自动按模组随机 1~3 只雕塑家或改头换面，亦可点击右侧随机重骰。"
        },
        {
          templateId: "r3_oil_elite",
          name: "油画修复室",
          role: "elite_shard",
          uniquePerFloor: true,
          boundMonsterId: "elite_face_ulcer",
          fixedShardId: "shard_3f_bug",
          sensoryType: "elite_shard",
          desc: "全身镜后盘踞高甲【啃面红疽】，镜框夹着《胭脂虫》残页。",
          dmNotes: "读残页破甲(+1 EXP)，高调自夸/互夸颜值直接收容为【封存的胭脂虫】。"
        },
        {
          templateId: "r3_lounge",
          name: "读者休息长廊",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "supply",
          desc: "《余光》黑影无视不回头即无伤；贩卖机高概率出【晴天苏打】。",
          dmNotes: "稀有汽水补给点。"
        },
        {
          templateId: "r3_pawnshop",
          name: "绿罩台灯杂物门",
          role: "portal",
          portalType: "pawnshop",
          uniquePerFloor: true,
          sensoryType: "portal",
          desc: "连拉三次台灯绳推门进入《万尘典当铺》，可典当记忆(RP)或旧道具换取钥匙与补给。",
          dmNotes: "物资置换点。"
        },
        {
          templateId: "r3_ink_crack",
          name: "渗墨夹缝门",
          role: "portal",
          portalTargetFloor: 2,
          portalType: "ink_crack",
          uniquePerFloor: true,
          sensoryType: "portal",
          desc: "未满 Lv.4 推门触发【6F惊魂一瞥】：全员 SAN Check，6F 一阶段检索永久 +1，随后落入 2F 随机房。",
          dmNotes: "高危跳层捷径。"
        },
        {
          templateId: "r3_comic",
          name: "连环画阅览角",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "supply",
          desc: "散落《芥子小人书》，高概率搜出【半块万能橡皮】或【芥子手账残页】。",
          dmNotes: "奇物补给角。"
        }
      ]
    },

    // 2F：历史·地理区（8房 · 紧凑 4x3 网格）
    2: {
      floor: 2,
      code: "FLOOR_02",
      callNumber: "CLASS K // 历史地理舆图",
      name: "2F 历史·地理区",
      realm: "abyss",
      threat: "中度威胁 · 地形篡改",
      fixedLayout: false,
      gridCols: 4,
      gridRows: 3,
      roomQuota: 8,
      genericMonsterWeights: [
        { id: "none", weight: 50 },
        { id: "mob_living_books", weight: 32 },
        { id: "mob_head_swapper", weight: 10 },
        { id: "mob_sculptor_1", weight: 8 }
      ],
      fixedRooms: [
        {
          templateId: "r2_entry",
          name: "2F楼梯间",
          role: "entry",
          uniquePerFloor: true,
          sensoryType: "normal",
          desc: "承接 3F 下行通道，满地泛黄的闻山市旧舆图。",
          dmNotes: "冲刺 Lv.4/Lv.5 关键层。"
        },
        {
          templateId: "r2_guide",
          name: "2F索书导览台",
          role: "guide_desk",
          uniquePerFloor: true,
          fixedDiaryId: "diary_4",
          guaranteesKey: true,
          sensoryType: "guide_desk",
          desc: "固定得【程爱手记④】(+1 EXP) 与保底【2F钥匙】。若《测绘家》未清除则屏幕乱码，合上测绘家地图册后恢复锚定并开升降梯。",
          dmNotes: "手记④在神秘脚步声处留白。"
        },
        {
          templateId: "r2_gazetteer_elite",
          name: "潮湿地方志库",
          role: "elite_shard",
          uniquePerFloor: true,
          boundMonsterId: "elite_voice_leech",
          fixedShardId: "shard_2f_conch",
          sensoryType: "elite_shard",
          desc: "墙角盘踞伪声夺喉的【窃声软蛭】，木桌摊着半成品草稿《留声海螺》。",
          dmNotes: "读草稿(+1 EXP)并动笔补完温和结尾，直接钙化为【留声海螺】。"
        },
        {
          templateId: "r2_stairs",
          name: "灰白书脊房",
          role: "stairs_down",
          targetFloor: 1,
          uniquePerFloor: true,
          sensoryType: "stairs_down",
          desc: "整屋灰白色书脊地方编年史，后方石阶直通 1F 中央大厅。",
          dmNotes: "连接 1F 中央大厅。"
        }
      ],
      chatroomPool: [
        {
          templateId: "r2_chat_polar",
          name: "缩微胶片密档室",
          role: "chatroom",
          puzzleId: "chat_2f_polar",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "缩微阅读器显示极地测绘与熊色推理题，可发往【公共聊天室】求助。",
          dmNotes: "谜底【北极点/白熊】：+1 EXP、强制指令+1、止血宣纸书签。"
        },
        {
          templateId: "r2_chat_coins",
          name: "古钱币陈列室",
          role: "chatroom",
          puzzleId: "chat_2f_coins",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "展柜四件文物三假一真断代题，可连线【公共聊天室】鉴宝。",
          dmNotes: "谜底【D 北宋交子】：+1 EXP、强制指令+1、陈皮热茶。"
        }
      ],
      randomRoomPool: [
        {
          templateId: "r2_cartography",
          name: "舆图绘制室",
          role: "normal",
          uniquePerFloor: true,
          boundMonsterId: "mob_cartographer",
          sensoryType: "native_mob",
          desc: "无攻击性的《测绘家》正篡改地形，合拢其身旁地图册(DC3)即消散(+1 EXP)并解除导览台乱码。",
          dmNotes: "专属机制怪房。"
        },
        {
          templateId: "r2_warhistory",
          name: "古战史阅览室",
          role: "normal",
          uniquePerFloor: true,
          boundMonsterId: "mob_dead_corps",
          sensoryType: "native_mob",
          desc: "红黑两支《死兵团》正在互砍，潜行合上双方领队兵书(DC4)可一举清场获 +2 EXP。",
          dmNotes: "专属机制怪房。"
        },
        {
          templateId: "r2_dutyroom",
          name: "夜间值班室",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "supply",
          desc: "值班行军床与药箱，高概率搜出备用钥匙或热茶。",
          dmNotes: "安全补给点。"
        },
        {
          templateId: "r2_oldphoto",
          name: "旧城老照片库",
          role: "normal",
          uniquePerFloor: false,
          sensoryType: "normal",
          desc: "存有 1989 年福临老街与照相馆旧档，翻阅归档得 +1 EXP 与止血宣纸书签。",
          dmNotes: "《昨日相机》暗线房。"
        },
        {
          templateId: "r2_specimen",
          name: "勘探标本储藏间",
          role: "normal",
          uniquePerFloor: false,
          defaultGenericMonster: "mob_living_books",
          sensoryType: "native_mob",
          desc: "勘探志化作《活化图书》盘旋，清理归位(+1 EXP)后可搜寻短撬棍。",
          dmNotes: "常规战斗补给点。"
        }
      ]
    },

    // 1F：中央大厅（5房 · 紧凑 3x3 网格）
    1: {
      floor: 1,
      code: "FLOOR_01",
      callNumber: "LOBBY // 中央大厅",
      name: "1F 中央大厅",
      realm: "abyss",
      threat: "整备与现实出口",
      fixedLayout: false,
      gridCols: 3,
      gridRows: 3,
      roomQuota: 5,
      genericMonsterWeights: [
        { id: "none", weight: 90 },
        { id: "mob_living_books", weight: 10 }
      ],
      fixedRooms: [
        {
          templateId: "r1_elevator",
          name: "中央升降梯口",
          role: "entry",
          uniquePerFloor: true,
          boundMonsterId: "npc_librarian",
          sensoryType: "guide_desk",
          desc: "贯通全馆的黄铜升降梯。《图书管理员》在此核验：满 Lv.4 即放行乘梯直达 6F 决战。",
          dmNotes: "通往 6F 主干枢纽。"
        },
        {
          templateId: "r1_service",
          name: "总服务台与书车",
          role: "guide_desk",
          uniquePerFloor: true,
          guaranteesKey: true,
          sensoryType: "supply",
          desc: "经验保底点：若还差 1~2 EXP 未满 Lv.4，整理归还书车即可补齐！抽屉含常规补给。",
          dmNotes: "防卡关保底升 Lv.4。"
        },
        {
          templateId: "r1_lostfound",
          name: "失物招领处",
          role: "normal",
          uniquePerFloor: true,
          sensoryType: "portal",
          desc: "若 3F 未进过《万尘典当铺》，此处内侧木门连拉三次台灯绳可作为保底交易入口。",
          dmNotes: "决战前最后置换点。"
        },
        {
          templateId: "r1_exit",
          name: "图书馆正门",
          role: "exit",
          uniquePerFloor: true,
          sensoryType: "exit",
          desc: "门外透进仙江区白光。推门即结束副本：救出程爱为【结局B】；未击败 BOSS 提前推门为【半途撤离结局A】。",
          dmNotes: "唯一现实出口。"
        }
      ],
      chatroomPool: [
        {
          templateId: "r1_chat_worm",
          name: "逾期回收密码箱",
          role: "chatroom",
          puzzleId: "chat_1f_bookworm",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "铁箱锁着“两卷并排西文书书虫咬穿毫米数”陷阱题，可发往【公共聊天室】求助。",
          dmNotes: "谜底【10毫米】：+1 EXP、强制指令+1、热茶+香片。"
        },
        {
          templateId: "r1_chat_clock",
          name: "值班挂钟储物柜",
          role: "chatroom",
          puzzleId: "chat_1f_clock",
          uniquePerFloor: true,
          sensoryType: "chatroom",
          desc: "12小时内时针与分针重合次数题，可连线【公共聊天室】求助。",
          dmNotes: "谜底【11次】：+1 EXP、强制指令+1、热茶+香片。"
        }
      ],
      randomRoomPool: []
    }
  }
};
