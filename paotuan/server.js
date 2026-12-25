#!/usr/bin/env node
'use strict';

/**
 * 单房间 · 怪啖跑团平台（1d6 规则） —— 自包含服务端
 * ---------------------------------------------------------
 * 仅使用 Node 内置模块（http / fs / path / crypto + 全局 fetch）。
 * 数据层可插拔：配置了 SUPABASE_URL + SUPABASE_ANON_KEY 走 PostgREST，
 * 否则走内存。两种模式共用同一套业务处理逻辑。
 *
 * 启动：node server.js      （可配 PORT / HOST）
 */

const http = require('http');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { compressImageBuffer } = require('./image-compress');

const PORT = Number(process.env.PORT || 8081);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || '').trim();
const USE_DB = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

const T_CHAR = 'characters';
const T_MSG = 'messages';
const T_ROOM = 'room_state';

/* 怪啖论坛（本地项目）角色卡同步源 */
const FORUM_DB_PATH = String(process.env.GUAI_DAN_DB || 'E:\\绘画\\2026\\企划\\怪啖论坛\\Web\\data\\db.json');
const FORUM_AVATAR_DIR = path.join(path.dirname(FORUM_DB_PATH), 'files', 'avatars');
/* 论坛表情包文件目录（和论坛共用同一份，不复制不冗余） */
const FORUM_EMOJI_DIR = path.join(path.dirname(FORUM_DB_PATH), 'files', 'emojis');
const AVATAR_DIR = path.join(ROOT, 'avatars');

/* =========================================================================
 * 一、规则数据
 * ========================================================================= */

const ABILITIES = [
  { id: 'str', name: '力量', en: 'STR' },
  { id: 'dex', name: '敏捷', en: 'DEX' },
  { id: 'con', name: '体质', en: 'CON' },
  { id: 'inte', name: '智力', en: 'INT' },
  { id: 'wis', name: '感知', en: 'WIS' },
  { id: 'cha', name: '魅力', en: 'CHA' },
];

const SKILLS = [
  { id: 'athletics', name: '运动', en: 'Athletics', ability: 'str' },

  { id: 'acrobatics', name: '体操', en: 'Acrobatics', ability: 'dex' },
  { id: 'sleight', name: '巧手', en: 'Sleight of Hand', ability: 'dex' },
  { id: 'stealth', name: '隐匿', en: 'Stealth', ability: 'dex' },

  { id: 'arcana', name: '奥秘', en: 'Arcana', ability: 'inte' },
  { id: 'history', name: '历史', en: 'History', ability: 'inte' },
  { id: 'investigation', name: '调查', en: 'Investigation', ability: 'inte' },
  { id: 'nature', name: '自然', en: 'Nature', ability: 'inte' },
  { id: 'religion', name: '宗教', en: 'Religion', ability: 'inte' },

  { id: 'animal', name: '驯兽', en: 'Animal Handling', ability: 'wis' },
  { id: 'insight', name: '洞悉', en: 'Insight', ability: 'wis' },
  { id: 'medicine', name: '医药', en: 'Medicine', ability: 'wis' },
  { id: 'perception', name: '察觉', en: 'Perception', ability: 'wis' },
  { id: 'survival', name: '求生', en: 'Survival', ability: 'wis' },

  { id: 'deception', name: '欺瞒', en: 'Deception', ability: 'cha' },
  { id: 'intimidation', name: '威吓', en: 'Intimidation', ability: 'cha' },
  { id: 'performance', name: '表演', en: 'Performance', ability: 'cha' },
  { id: 'persuasion', name: '说服', en: 'Persuasion', ability: 'cha' },
];

const CLASSES = [
  '野蛮人', '吟游诗人', '牧师', '德鲁伊', '战士', '武僧',
  '圣武士', '游侠', '游荡者', '术士', '邪术师', '法师',
];

// 15 种官方状态
const CONDITIONS = [
  { id: 'blinded', name: '目盲', desc: '无法视物，攻击检定劣势，受攻击时为优势' },
  { id: 'charmed', name: '魅惑', desc: '不能攻击魅惑来源，来源对其社交检定有优势' },
  { id: 'deafened', name: '耳聋', desc: '无法听见声音，依赖听觉的检定自动失败' },
  { id: 'exhausted', name: '力竭', desc: '累计等级，逐级叠加减值（1~6 级）' },
  { id: 'frightened', name: '恐慌', desc: '看见来源时攻击与检定劣势，且不能主动靠近' },
  { id: 'grappled', name: '被擒', desc: '速度归零，可挣脱' },
  { id: 'incapacitated', name: '失能', desc: '不能动作或反应' },
  { id: 'invisible', name: '隐形', desc: '无法被看见，攻击为优势' },
  { id: 'paralyzed', name: '麻痹', desc: '失能且无法移动，受攻击为优势' },
  { id: 'petrified', name: '石化', desc: '化为石头，失能且失去知觉' },
  { id: 'poisoned', name: '中毒', desc: '攻击检定与属性检定劣势' },
  { id: 'prone', name: '倒地', desc: '移动力受限，近战攻击对其优势' },
  { id: 'restrained', name: '束缚', desc: '速度归零，攻击与敏捷豁免劣势' },
  { id: 'stunned', name: '震慑', desc: '失能、无法移动，力量与敏捷豁免自动失败' },
  { id: 'unconscious', name: '昏迷', desc: '失能、倒地、无法行动' },
];

const ABILITY_IDS = ABILITIES.map((a) => a.id);

/* ------------------------- 怪啖自创规则 · 1d6 版 -------------------------
 * 一切默认掷 1d6（优势/劣势 2d6 取高低），不加任何属性/熟练修正。
 * 角色数值只有 HP + SAN；没有检定 / DC 判定，只剩下自由掷骰和战斗。
 * 序章 BUFF 提供 HP 加成。
 */
const BUFFS = [
  {
    id: 'combat', name: '战斗专精', desc: '战斗相关判定 DC-2',
    hpBonus: 0, dcMod: { combat: -2, investigate: 0 },
  },
  {
    id: 'investigate', name: '专心调查', desc: '线索调查相关判定 DC-2，HP+1',
    hpBonus: 1, dcMod: { combat: 0, investigate: -2 },
  },
  {
    id: 'balanced', name: '均衡主义', desc: '战斗和调查判定 DC 均-1，HP+1',
    hpBonus: 1, dcMod: { combat: -1, investigate: -1 },
  },
  {
    id: 'gambler', name: '赌徒', desc: '不加点数、纯靠运气，可强制逆转一次判定失败，HP+2',
    hpBonus: 2, dcMod: { combat: 0, investigate: 0 }, reverse: true,
  },
];
const BUFF_MAP = new Map(BUFFS.map((b) => [b.id, b]));

/** 取角色 BUFF（未选返回 null） */
function getBuff(c) {
  return c && BUFF_MAP.has(String(c.buff || '')) ? BUFF_MAP.get(String(c.buff)) : null;
}

/** BUFF 的 HP 加成 */
function buffHpBonus(buffId) {
  const b = BUFF_MAP.has(String(buffId || '')) ? BUFF_MAP.get(String(buffId)) : null;
  return b ? Number(b.hpBonus) || 0 : 0;
}

/* ---------- 骰子用途：调查骰 / 战斗骰 ----------
 * 序章 BUFF 的 DC 减免靠这个区分：战斗专精只减战斗骰，专心调查只减调查骰。
 * 只有这两种，没有「不分类」；不传或传错一律按战斗骰处理。
 */
const ROLL_USAGES = ['investigate', 'combat'];
const ROLL_USAGE_CN = { investigate: '调查', combat: '战斗' };

function rollUsage(v) {
  const s = String(v || '');
  return ROLL_USAGES.includes(s) ? s : 'combat';
}

function rollUsageCn(v) {
  return ROLL_USAGE_CN[rollUsage(v)] || '';
}

/** 某个角色在某个用途上的 DC 修正（没选 BUFF = 0） */
function buffDcMod(char, usage) {
  const u = rollUsage(usage);
  const b = getBuff(char);
  if (!b || !b.dcMod) return 0;
  return Number(b.dcMod[u]) || 0;
}

/* =========================================================================
 * 二、基础工具
 * ========================================================================= */

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/** 怪啖规则：一切默认掷 1d6 */
function d6() {
  return crypto.randomInt(1, 7);
}

/** 生命骰之类的小骰子 */
function rollDie(sides) {
  const n = Math.max(2, Math.min(100, Number(sides) || 6));
  return crypto.randomInt(1, n + 1);
}

function dN(sides) {
  return crypto.randomInt(1, sides + 1);
}

/* ---------- 系统骰：拼点时系统方掷什么，由主持人决定 ---------- */
const SYS_DICE_SIDES = [6, 12, 20];

/** 两组不同面数的骰子 + 修正，可以拼出 1d20+1d6+2 这种 */
function sysDiceSpec(body) {
  const b = body || {};
  const pickSides = (v) => (SYS_DICE_SIDES.includes(Number(v)) ? Number(v) : 6);
  const groups = [];
  const g1 = { sides: pickSides(b.sysSides), count: clampInt(b.sysCount, 0, 10, 1) };
  const g2 = { sides: pickSides(b.sysSides2), count: clampInt(b.sysCount2, 0, 10, 0) };
  if (g1.count > 0) groups.push(g1);
  if (g2.count > 0) groups.push(g2);
  if (!groups.length) groups.push({ sides: g1.sides, count: 1 });
  const mod = clampInt(b.sysMod, -9, 9, 0);
  return { groups, mod, sides: groups[0].sides, count: groups[0].count };
}

/** 老数据（只有 sides/count、甚至没有 sysDice）兜底 */
function sysDiceOf(meta) {
  const d = meta && meta.sysDice ? meta.sysDice : null;
  if (d && Array.isArray(d.groups) && d.groups.length) {
    const groups = d.groups
      .map((g) => ({
        sides: SYS_DICE_SIDES.includes(Number(g.sides)) ? Number(g.sides) : 6,
        count: clampInt(g.count, 0, 10, 1),
      }))
      .filter((g) => g.count > 0);
    if (groups.length) {
      const mod = clampInt(d.mod, -9, 9, 0);
      return { groups, mod, sides: groups[0].sides, count: groups[0].count };
    }
  }
  const sides = d && SYS_DICE_SIDES.includes(Number(d.sides)) ? Number(d.sides) : 6;
  const count = d ? clampInt(d.count, 1, 10, 1) : 1;
  const mod = d ? clampInt(d.mod, -9, 9, 0) : clampInt(meta && meta.sysMod, -9, 9, 0);
  return { groups: [{ sides, count }], mod, sides, count };
}

/** 掷系统骰：各组的骰子逐个掷，点数全加起来再加修正 */
function rollSysDice(spec) {
  const groups = (Array.isArray(spec.groups) && spec.groups.length)
    ? spec.groups
    : [{ sides: spec.sides || 6, count: spec.count || 1 }];
  const rolls = [];
  for (const g of groups) {
    const sides = SYS_DICE_SIDES.includes(Number(g.sides)) ? Number(g.sides) : 6;
    const n = clampInt(g.count, 0, 10, 1);
    for (let i = 0; i < n; i++) rolls.push(rollDie(sides));
  }
  const sum = rolls.reduce((a, b) => a + b, 0);
  return { rolls, sum, total: sum + (Number(spec.mod) || 0), groups };
}

/** 显示用：1d20+1d6+2 */
function sysDiceText(spec) {
  const groups = (Array.isArray(spec.groups) && spec.groups.length)
    ? spec.groups
    : [{ sides: spec.sides || 6, count: spec.count || 1 }];
  const base = groups.filter((g) => Number(g.count) > 0)
    .map((g) => `${Number(g.count)}d${Number(g.sides)}`).join('+') || '1d6';
  const mod = Number(spec.mod) || 0;
  if (!mod) return base;
  return `${base}${mod > 0 ? '+' : ''}${mod}`;
}

function nowISO() {
  return new Date().toISOString();
}

function uid(prefix) {
  return (prefix || '') + crypto.randomBytes(6).toString('hex');
}

/** 号#xxxx —— 展示用身份标签（现在账号即玩家名，原样返回） */
function displayId(clientId) {
  const s = String(clientId || '').trim();
  return s || '匿名';
}

function sendBody(res, status, body, headers) {
  const accepted = String(res.req?.headers['accept-encoding'] || '').split(',').some(part => {
    const [name, ...params] = part.trim().split(';');
    return name === 'gzip' && !params.some(p => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  });
  const compressible = /^(text\/|application\/(json|javascript)|image\/svg)/.test(headers['Content-Type'] || '');
  const finish = (data, encoded) => {
    if (res.destroyed) return;
    res.writeHead(status, Object.assign({}, headers, { 'Content-Length': data.length, Vary: 'Accept-Encoding' }, encoded ? { 'Content-Encoding': 'gzip' } : {}));
    res.end(data);
  };
  if (accepted && compressible && body.length >= 4096) {
    zlib.gzip(body, { level: zlib.constants.Z_BEST_SPEED }, (err, compressed) => {
      if (err || compressed.length >= body.length) finish(body, false);
      else finish(compressed, true);
    });
    return;
  }
  finish(body, false);
}

function json(res, status, payload, extraHeaders) {
  const body = Buffer.from(JSON.stringify(payload));
  return sendBody(res, status, body, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  }, extraHeaders || {}));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(httpError(413, '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(httpError(400, 'JSON 解析失败'));
      }
    });
    req.on('error', reject);
  });
}

/* =========================================================================
 * 三、骰子引擎（全部在服务端结算）
 * ========================================================================= */

/**
 * 解析骰子表达式：支持单组 NdM±K，也支持多组混骰 1d20+2d6 / 2d6+1d6+3。
 * 返回 { groups, n, sides, flat, text }（n/sides 取第一组，兼容旧调用）
 */
function parseDice(expr) {
  const raw = String(expr == null ? '' : expr).replace(/\s+/g, '').toLowerCase();
  if (!raw) throw httpError(400, '骰子表达式为空');

  if (/^[+-]?\d+$/.test(raw)) {
    const flat = parseInt(raw, 10);
    return { groups: [], n: 0, sides: 0, flat, text: String(flat) };
  }

  const signed = raw.replace(/-/g, '+-');
  const parts = signed.split('+').filter((s) => s !== '');
  const groups = [];
  let flat = 0;
  let bad = false;
  for (const p of parts) {
    const mm = p.replace(/^\+/, '').match(/^(\d{0,2})d(\d{1,4})$/);
    if (mm) {
      groups.push({
        n: clampInt(mm[1] === '' ? 1 : mm[1], 1, 40, 1),
        sides: clampInt(mm[2], 2, 1000, 6),
      });
      continue;
    }
    if (/^[+-]?\d{1,4}$/.test(p)) { flat += parseInt(p, 10); continue; }
    bad = true;
    break;
  }
  if (bad || !groups.length) {
    throw httpError(400, '无法解析骰子表达式，示例：1d20 / 2d6+3 / 1d20+2d6');
  }

  const text = groups.map((g) => `${g.n}d${g.sides}`).join('+')
    + (flat ? (flat > 0 ? `+${flat}` : `${flat}`) : '');
  return {
    groups,
    n: groups[0].n,
    sides: groups[0].sides,
    flat,
    text,
  };
}

/** 投一次（不含 adv/dis），多组骰逐个掷、全部相加 */
function rollOnce(parsed) {
  const groups = Array.isArray(parsed.groups) && parsed.groups.length
    ? parsed.groups
    : (parsed.n ? [{ n: parsed.n, sides: parsed.sides }] : []);
  const rolls = [];
  let sum = 0;
  for (const g of groups) {
    for (let i = 0; i < g.n; i += 1) {
      const v = g.sides ? dN(g.sides) : 0;
      rolls.push(v);
      sum += v;
    }
  }
  return { rolls, total: sum + (Number(parsed.flat) || 0) };
}

function formatRolls(rolls) {
  if (!rolls.length) return '';
  return `[${rolls.join(',')}]`;
}

/** 自由掷骰：NdM±K，支持 adv/dis（整条表达式掷两次取高/低） */
function rollExpression(expr, mode) {
  const parsed = parseDice(expr);
  const m = mode === 'adv' || mode === 'dis' ? mode : 'normal';

  if (m === 'normal') {
    const r = rollOnce(parsed);
    return {
      parsed, mode: m, rolls: [r.rolls], totals: [r.total], total: r.total, kept: 0,
      detail: `${parsed.text} ${formatRolls(r.rolls)}${parsed.n ? (parsed.flat ? ` ${parsed.flat > 0 ? '+' : '-'} ${Math.abs(parsed.flat)}` : '') : ''} = ${r.total}`,
    };
  }

  const a = rollOnce(parsed);
  const b = rollOnce(parsed);
  const useA = m === 'adv' ? a.total >= b.total : a.total <= b.total;
  const kept = useA ? a : b;
  return {
    parsed, mode: m, rolls: [a.rolls, b.rolls], totals: [a.total, b.total], total: kept.total, kept: useA ? 0 : 1,
    detail: `${parsed.text} ${m === 'adv' ? '优势' : '劣势'} → ${formatRolls(a.rolls)}=${a.total} / ${formatRolls(b.rolls)}=${b.total} → 取 ${kept.total}`,
  };
}

/* =========================================================================
 * 四、房间状态默认值
 * ========================================================================= */

/** 伪梦神 BOSS 战的默认状态（phase 1 一阶段 / 2 二阶段吟诵 / 3 虚弱收尾） */
function defaultBoss() {
  return {
    on: false,
    phase: 1,
    hp: 10,
    maxHp: 10,
    round: 1,
    attack: '1d20+2d6',
    /* 吟诵中免疫攻击 */
    immune: false,
    /* 本轮禁止出战（上轮拼点输掉的人） */
    benched: [],
    /* 这批禁赛是第几轮判下的，用来判断「只禁一轮」何时解除 */
    benchedRound: 0,
    /* 本轮出战名单（角色卡 id） */
    standby: [],
    puppets: [],
    /* 精神攻击判定失败的人：本轮不能攻击傀儡 */
    stunned: [],
    /* 二阶段回合结构：puppet = 傀儡攻击阶段；player = 玩家行动阶段 */
    p2stage: 'puppet',
    /* 傀儡攻击阶段：已经攻击过的存货傀儡数量 */
    p2atkIdx: 0,
    /* 玩家行动阶段：本轮可行动的人（按先攻顺序的角色卡 id） */
    p2actorIds: [],
    p2actorIdx: 0,
    /* 本轮已经行动过的人 */
    p2acted: [],
    p2atkSeq: 0,
    playerSeq: 0,
    wakeDc: 4,
    wakeSeq: 0,
    inviteSeq: 0,
    spiritSeq: 0,
    puppetSeq: 0,
    finalSeq: 0,
    over: false,
  };
}

function cloneBoss() {
  return JSON.parse(JSON.stringify(defaultBoss()));
}

function defaultCombat() {
  return {
    /* 一场战斗的唯一编号：用来区分「本场」和上一场的消息，避免轮次进度串场 */
    id: '',
    active: false, round: 0, turn: 0, order: [], plotKill: false, channel: '', talkers: [], acting: [],
    /* 游戏模式：none 普通 / plotkill 剧情杀 / dream 伪梦神 BOSS 战 */
    gameMode: 'none',
    /* 剧情杀组队拼点：是否已经把 20 个狂热信徒全部击倒 */
    plotkillWin: false,
    /* 剧情杀组队拼点：第几轮（每次推送 +1） */
    plotkillRound: 0,
    /* 战斗禁言开关：默认都不禁，只有主持人勾选才禁（皮上=角色发言/动作，皮下=场外发言） */
    lockOoc: false,
    lockIc: false,
    /* 玩家点「我 RP 完了」的记录：绑在最近一次推送上（seq 变了就是新一批人） */
    rpDone: { seq: 0, ids: [] },
    boss: defaultBoss(),
  };
}

function defaultRoom() {
  return { dm: null, announcement: null, gmNotes: '', combat: defaultCombat(), channels: [{ id: 'main', name: '主频道', dm: null }] };
}

/** BOSS 状态归一化：字段缺失时回落到默认值 */
function normalizeBoss(input) {
  const out = defaultBoss();
  if (!input || typeof input !== 'object') return out;
  out.on = Boolean(input.on);
  out.phase = [1, 2, 3].includes(Number(input.phase)) ? Number(input.phase) : 1;
  out.maxHp = clampInt(input.maxHp, 1, 999, 10);
  out.hp = clampInt(input.hp, 0, out.maxHp, out.maxHp);
  out.round = clampInt(input.round, 1, 999, 1);
  out.attack = input.attack ? String(input.attack).slice(0, 20) : '1d20+2d6';
  out.immune = Boolean(input.immune);
  out.over = Boolean(input.over);
  out.wakeDc = clampInt(input.wakeDc, 1, 20, 4);
  out.wakeSeq = clampInt(input.wakeSeq, 0, 1e12, 0);
  out.inviteSeq = clampInt(input.inviteSeq, 0, 1e12, 0);
  out.spiritSeq = clampInt(input.spiritSeq, 0, 1e12, 0);
  out.puppetSeq = clampInt(input.puppetSeq, 0, 1e12, 0);
  out.finalSeq = clampInt(input.finalSeq, 0, 1e12, 0);
  const strs = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  out.benched = strs(input.benched);
  out.benchedRound = clampInt(input.benchedRound, 0, 999, 0);
  out.standby = strs(input.standby);
  out.stunned = strs(input.stunned);
  out.puppets = Array.isArray(input.puppets)
    ? input.puppets
        .filter((p) => p && p.name)
        .map((p) => ({
          id: String(p.id || uid('pp-')),
          name: String(p.name).slice(0, 30),
          maxHp: clampInt(p.maxHp, 1, 999, 3),
          hp: clampInt(p.hp, 0, 999, 3),
        }))
    : [];
  out.p2stage = input.p2stage === 'player' ? 'player' : 'puppet';
  out.p2atkIdx = clampInt(input.p2atkIdx, 0, 99, 0);
  out.p2actorIdx = clampInt(input.p2actorIdx, 0, 999, 0);
  out.p2atkSeq = clampInt(input.p2atkSeq, 0, 1e12, 0);
  out.playerSeq = clampInt(input.playerSeq, 0, 1e12, 0);
  out.p2actorIds = strs(input.p2actorIds);
  out.p2acted = strs(input.p2acted);
  return out;
}

function normalizeRoom(input) {
  const out = defaultRoom();
  if (!input || typeof input !== 'object') return out;

  if (input.dm && input.dm.clientId) {
    out.dm = { clientId: String(input.dm.clientId), name: String(input.dm.name || '') };
  }

  if (typeof input.gmNotes === 'string') out.gmNotes = input.gmNotes.slice(0, 6000);

  if (input.announcement && typeof input.announcement === 'object' && input.announcement.text) {
    out.announcement = {
      text: String(input.announcement.text).slice(0, 600),
      by: String(input.announcement.by || '').slice(0, 40),
      at: String(input.announcement.at || ''),
    };
  }

  if (Array.isArray(input.channels) && input.channels.length) {
    const seen = new Set();
    const list = [];
    for (const c of input.channels) {
      if (!c || !c.id) continue;
      const id = String(c.id);
      if (seen.has(id)) continue;
      seen.add(id);
      /* 每个频道各有一个主持人；旧数据没有就留 null，稍后由 room.dm 迁移 */
      const chDm = (c.dm && c.dm.clientId)
        ? { clientId: String(c.dm.clientId), name: String(c.dm.name || '') }
        : null;
      list.push({ id, name: String(c.name || '频道').slice(0, 24), dm: chDm });
    }
    if (list.length) out.channels = list;
  }
  /* 迁移：老版本只有一个「房间级主持人」→ 归到主频道（第一个频道） */
  if (out.dm && !out.channels.some((c) => c.dm)) {
    out.channels[0].dm = { clientId: String(out.dm.clientId), name: String(out.dm.name || '') };
  }
  /* 反向同步：保留 room.dm 镜像 = 主频道主持人（兼容旧代码/旧前端） */
  out.dm = out.channels[0] && out.channels[0].dm ? out.channels[0].dm : null;

  if (input.combat && typeof input.combat === 'object') {
    const cb = input.combat;
    out.combat = {
      id: cb.id ? String(cb.id).slice(0, 40) : '',
      active: Boolean(cb.active),
      round: clampInt(cb.round, 0, 999, 0),
      turn: clampInt(cb.turn, 0, 999, 0),
      plotKill: Boolean(cb.plotKill),
      /* 游戏模式：剧情杀 / 伪梦神 BOSS 战 都归在这里 */
      gameMode: ['none', 'plotkill', 'dream'].includes(String(cb.gameMode))
        ? String(cb.gameMode)
        : (cb.plotKill ? 'plotkill' : 'none'),
      plotkillWin: Boolean(cb.plotkillWin),
      plotkillRound: clampInt(cb.plotkillRound, 0, 999, 0),
      boss: normalizeBoss(cb.boss),
      /* 默认不禁言：只有明确勾选 true 才禁（老数据缺字段按不锁处理） */
      lockOoc: cb.lockOoc === true,
      lockIc: cb.lockIc === true,
      /* 这场战斗发生在哪个频道：只有这个频道受「点名才能发言」限制 */
      channel: cb.channel ? String(cb.channel) : '',
      /* 当前可以发言的单位（主持人点名后开启，点「下一位」就换人） */
      talkers: Array.isArray(cb.talkers) ? cb.talkers.map(String).filter(Boolean) : [],
      acting: Array.isArray(cb.acting) ? cb.acting.map(String).filter(Boolean) : [],
      rpDone: {
        seq: clampInt(cb.rpDone && cb.rpDone.seq, 0, 1e12, 0),
        ids: Array.isArray(cb.rpDone && cb.rpDone.ids)
          ? cb.rpDone.ids.map(String).filter(Boolean)
          : [],
      },
      order: Array.isArray(cb.order)
        ? cb.order
            .filter((o) => o && o.name)
            .map((o) => ({
              id: String(o.id || uid('e-')),
              refId: o.refId ? String(o.refId) : null,
              name: String(o.name).slice(0, 40),
              kind: o.kind === 'monster' ? 'monster' : 'pc',
              init: clampInt(o.init, -99, 99, 0),
              hp: clampInt(o.hp, -99, 9999, 0),
              maxHp: clampInt(o.maxHp, 0, 9999, 10),
              attack: o.attack ? String(o.attack).slice(0, 20) : '',
              ac: clampInt(o.ac, 0, 99, 10),
              /* 平民标记：剧情杀里「普通信徒」不能打，强行判定会掉 SAN */
              civilian: Boolean(o.civilian),
              /* 狂热信徒标记：剧情杀组队拼点时，只有狂热信徒参与对方合计 */
              fanatic: Boolean(o.fanatic),
              ownerClientId: o.ownerClientId ? String(o.ownerClientId) : '',
              san: o.san === undefined || o.san === null ? undefined : clampInt(o.san, 0, 99, 0),
              hypnotized: Boolean(o.hypnotized),
              /* 是不是玩家主动「入梦」进入的催眠（用来区分无伤通关和全员失败） */
              slept: Boolean(o.slept),
            }))
        : [],
    };
    if (!out.combat.order.length) {
      /* 空战斗重置时保留剧情杀/游戏模式预设，避免开战前选的模式被清掉 */
      const keepPlotKill = out.combat.plotKill;
      const keepMode = out.combat.gameMode === 'dream' ? 'none' : out.combat.gameMode;
      const keepLockOoc = out.combat.lockOoc;
      const keepLockIc = out.combat.lockIc;
      out.combat = defaultCombat();
      out.combat.plotKill = keepPlotKill;
      out.combat.gameMode = keepMode;
      out.combat.lockOoc = keepLockOoc;
      out.combat.lockIc = keepLockIc;
    }
    if (out.combat.turn >= out.combat.order.length) out.combat.turn = 0;
  }

  return out;
}

/* =========================================================================
 * 五、数据层
 * ========================================================================= */

/* 背包道具定义：主持人给予、玩家使用。图片走静态 /items/<id>.webp */
const ITEMS = [
  { id: 'glasses', name: '眼镜', icon: '/items/glasses.webp' },
  { id: 'herbal', name: '闻山白花蛇草水', icon: '/items/herbal.webp' },
  { id: 'camcorder', name: '录像机', icon: '/items/camcorder.webp' },
  { id: 'vhs', name: '录像带', icon: '/items/vhs.webp' },
  { id: 'pen', name: '笔', icon: '/items/pen.webp' },
  { id: 'book', name: '书', icon: '/items/book.webp' },
  { id: 'candy', name: '神秘糖果', icon: '/items/candy.webp' },
  { id: 'chicken', name: '炸鸡', icon: '/items/chicken.webp' },
  { id: 'milk', name: '牛奶', icon: '/items/milk.webp' },
  { id: 'ice', name: '冰', icon: '/items/ice.webp' },
  { id: 'sausage', name: '玉米肠', icon: '/items/sausage.webp' },
  { id: 'gear', name: '数论之眼', icon: '/items/gear.webp' },
  { id: 'roach', name: '蟑螂', icon: '/items/roach.webp' },
  { id: 'soda', name: '矿泉水', icon: '/items/soda.webp' },
  { id: 'popsicle', name: '冰棍', icon: '/items/popsicle.webp' },
  { id: 'bird', name: '好多鸟', icon: '/items/bird.webp' },
  { id: 'icecream', name: '冰淇淋', icon: '/items/icecream.webp' },
  { id: 'applecandy', name: '苹果糖', icon: '/items/applecandy.webp' },
  { id: 'flashlight', name: '手电筒', icon: '/items/flashlight.webp' },
  { id: 'lantern', name: '提灯', icon: '/items/lantern.webp' },
];



const ITEM_MAP = new Map(ITEMS.map((x) => [x.id, x]));

const CHARACTER_DEFAULTS = {
  name: '未命名',
  isNpc: false,
  deathSaves: { s: 0, f: 0, dead: false, stable: false },
  owner: '',
  ownerClientId: '',
  avatar: '',
  maxHp: 8,
  hp: 8,
  san: 3,
  notes: '',
  buff: '',
  reverseUsed: false,
  inventory: [],
  /* 第二人格开关：罗明卡常开（见 ALT_CHAR_ID），字段仅兼容旧数据 */
  altPersona: false,
  /* 治疗骰：按真实世界日期记录当天是否已用过（卡主本人一天一次） */
  healDaily: {},
};

/**
 * 角色卡归一化。
 * 关键：先合并「已有记录 + 请求字段」，再归一化。
 * 这样 PATCH 只带 id+hp 时，不会把没带的字段重置成默认值。
 */
function normalizeCharacter(input, existing) {
  const base = existing ? Object.assign({}, CHARACTER_DEFAULTS, existing) : Object.assign({}, CHARACTER_DEFAULTS);
  const out = Object.assign({}, base);

  for (const key of Object.keys(CHARACTER_DEFAULTS)) {
    if (input && Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined) {
      out[key] = input[key];
    }
  }

  out.name = String(out.name || '未命名').trim().slice(0, 24) || '未命名';
  out.owner = String(out.owner || '').slice(0, 40);
  out.ownerClientId = String(out.ownerClientId || '').slice(0, 64);
  out.avatar = String(out.avatar || '').slice(0, 300);

  out.isNpc = Boolean(out.isNpc);
  const ds = out.deathSaves && typeof out.deathSaves === 'object' ? out.deathSaves : {};
  out.deathSaves = {
    s: clampInt(ds.s, 0, 3, 0),
    f: clampInt(ds.f, 0, 3, 0),
    dead: Boolean(ds.dead),
    stable: Boolean(ds.stable),
  };

  out.maxHp = clampInt(out.maxHp, 1, 9999, 8);
  out.hp = clampInt(out.hp, -99, out.maxHp, out.maxHp);
  out.san = clampInt(out.san, 0, 99, 3);
  out.notes = String(out.notes || '').slice(0, 4000);

  /* 怪啖规则：序章 BUFF 四选一；赌徒逆转次数 */
  out.buff = BUFF_MAP.has(String(out.buff || '')) ? String(out.buff) : '';
  out.reverseUsed = Boolean(out.reverseUsed);
  out.altPersona = Boolean(out.altPersona);
  /* 治疗骰使用记录：{ 'YYYY-MM-DD': true }，只保留最近 8 天 */
  const hd = out.healDaily && typeof out.healDaily === 'object' && !Array.isArray(out.healDaily)
    ? out.healDaily : {};
  const hdKeys = Object.keys(hd).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  out.healDaily = {};
  for (const k of hdKeys.slice(-8)) out.healDaily[k] = Boolean(hd[k]);

  /* 背包：[{itemId, qty}]，只允许已知道具、数量 1-99，最多 20 格 */
  const inv = Array.isArray(out.inventory) ? out.inventory : [];
  const mergedInv = new Map();
  for (const e of inv) {
    if (!e || !ITEM_MAP.has(String(e.itemId || ''))) continue;
    const id = String(e.itemId);
    const qty = clampInt(e.qty, 1, 99, 1);
    mergedInv.set(id, Math.min(99, (mergedInv.get(id) || 0) + qty));
  }
  out.inventory = [...mergedInv.entries()].slice(0, 20).map(([itemId, qty]) => ({ itemId, qty }));

  /* 清掉旧 DND 字段，避免残留数据污染前端 */
  for (const key of ['weapons', 'slots', 'cls', 'level', 'str', 'dex', 'con', 'inte', 'wis', 'cha', 'ac', 'proficient', 'conditions']) {
    delete out[key];
  }

  return out;
}

function characterView(c) {
  const view = Object.assign({}, c);
  view.playerName = c.owner || '';
  view.buffInfo = getBuff(c);
  view.reverseReady = Boolean(getBuff(c) && getBuff(c).reverse && !c.reverseUsed);
  if (view.san === undefined || view.san === null) view.san = 3;
  /* 极简规则：对外只暴露血量相关字段，旧存档的 DND 字段一律不返回 */
  for (const key of ['weapons', 'slots', 'cls', 'level', 'str', 'dex', 'con', 'inte', 'wis', 'cha', 'ac', 'proficient', 'conditions']) {
    delete view[key];
  }
  return view;
}

class MemoryStore {
  constructor() {
    this.characters = [];
    this.messages = [];
    this.room = defaultRoom();
    this.seq = 0;
    /* 消息「被改动」的计数器：编辑/折叠/删除不改 maxSeq，靠它让前端知道要刷新 */
    this.msgRev = 0;
    /* 每个版本改了哪几条：msgRev -> Set<seq>。只保留最近 800 个版本 */
    this.touchedByRev = new Map();
    /* 只读缓存：/api/state 被所有客户端每 2.5 秒轮询一次，不能每次都把
       1500 条消息 + 75 张卡深拷贝再序列化一遍。角色卡视图和房间状态
       序列化成 JSON 缓存住，只在写操作时失效（见 _invalReadCache）。 */
    this._charsViewJson = null;
    this._roomJsonDm = null;
    this._roomJsonPlayer = null;
  }

  _invalReadCache() {
    this._charsViewJson = null;
    this._roomJsonDm = null;
    this._roomJsonPlayer = null;
  }

  /* 当前最大消息 seq：insertMessage 维护的计数器，O(1)，不用扫全表 */
  async getMaxSeq() {
    return Number(this.seq || 0);
  }

  /* 取单条消息（带补丁的老消息用），不用为了一条克隆 1500 条 */
  async getMessage(seq) {
    const found = this.messages.find((m) => Number(m.seq) === Number(seq));
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  /* 75 张角色卡视图的序列化结果，卡有增删改才重算 */
  async getCharsViewJson() {
    if (!this._charsViewJson) {
      this._charsViewJson = JSON.stringify(this.characters.map(characterView));
    }
    return this._charsViewJson;
  }

  /* 房间状态的序列化结果：主持人 / 玩家各一份（玩家版去掉 gmNotes 和剧情杀开关） */
  async getRoomJson(isDm) {
    if (isDm) {
      if (!this._roomJsonDm) this._roomJsonDm = JSON.stringify(this.room);
      return this._roomJsonDm;
    }
    if (!this._roomJsonPlayer) {
      const copy = Object.assign({}, this.room);
      delete copy.gmNotes;
      if (copy.combat) {
        copy.combat = Object.assign({}, copy.combat);
        delete copy.combat.plotKill;
      }
      this._roomJsonPlayer = JSON.stringify(copy);
    }
    return this._roomJsonPlayer;
  }

  _touchMsg(seq, rev) {
    if (!this.touchedByRev.has(rev)) this.touchedByRev.set(rev, new Set());
    this.touchedByRev.get(rev).add(Number(seq));
    while (this.touchedByRev.size > 800) {
      this.touchedByRev.delete(this.touchedByRev.keys().next().value);
    }
  }

  async loadState() {
    return JSON.parse(JSON.stringify(this.room));
  }

  async saveState(data) {
    this.room = normalizeRoom(data);
    this._invalReadCache();
    return this.room;
  }

  async listCharacters() {
    return this.characters.map((c) => JSON.parse(JSON.stringify(c)));
  }

  async insertCharacter(c) {
    this.characters.push(JSON.parse(JSON.stringify(c)));
    this._invalReadCache();
    return JSON.parse(JSON.stringify(c));
  }

  async patchCharacter(id, fields) {
    const idx = this.characters.findIndex((c) => c.id === id);
    if (idx < 0) return null;
    this.characters[idx] = Object.assign({}, this.characters[idx], fields);
    this._invalReadCache();
    return JSON.parse(JSON.stringify(this.characters[idx]));
  }

  async deleteCharacter(id) {
    const before = this.characters.length;
    this.characters = this.characters.filter((c) => c.id !== id);
    this._invalReadCache();
    return this.characters.length < before;
  }

  async listMessages(since) {
    const from = Number(since) || 0;
    return this.messages.filter((m) => m.seq > from).map((m) => JSON.parse(JSON.stringify(m)));
  }

  async insertMessage(m) {
    this.seq += 1;
    const row = Object.assign({}, m, { seq: this.seq });
    this.messages.push(JSON.parse(JSON.stringify(row)));
    return JSON.parse(JSON.stringify(row));
  }

  async patchMessage(seq, fields) {
    const idx = this.messages.findIndex((m) => m.seq === Number(seq));
    if (idx < 0) return null;
    this.messages[idx] = Object.assign({}, this.messages[idx], fields);
    this.msgRev += 1;
    this._touchMsg(seq, this.msgRev);
    return JSON.parse(JSON.stringify(this.messages[idx]));
  }

  async deleteMessage(seq) {
    const before = this.messages.length;
    this.messages = this.messages.filter((m) => m.seq !== Number(seq));
    if (this.messages.length < before) {
      this.msgRev += 1;
      this._touchMsg(seq, this.msgRev);
    }
    return this.messages.length < before;
  }
}

/* ---------- 文件持久化：没配 Supabase 时把状态落到 data/store.json ----------
 * 纯内存模式重启即丢数据，跑团日志不能这么处理。继承 MemoryStore 的所有语义，
 * 每次写操作后节流落盘（临时文件 + rename 原子写），进程退出前强制 flush。
 */
const STORE_DIR = String(process.env.QQ_PAOTUAN_DATA || path.join(ROOT, 'data')).trim();
const STORE_FILE = path.join(STORE_DIR, 'store.json');

class FileStore extends MemoryStore {
  constructor(file) {
    super();
    this.file = file;
    this._dirty = false;
    this._timer = null;
    this._load();
  }

  _load() {
    let raw;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('[store] 读取 ' + this.file + ' 失败：' + err.message);
      return;
    }
    try {
      const d = JSON.parse(raw);
      this.characters = Array.isArray(d.characters) ? d.characters : [];
      this.messages = Array.isArray(d.messages) ? d.messages : [];
      this.room = normalizeRoom(d.room || defaultRoom());
      const maxSeq = this.messages.reduce((n, m) => Math.max(n, Number(m.seq) || 0), 0);
      this.seq = Math.max(Number(d.seq) || 0, maxSeq);
      console.log('[store] 已载入 ' + this.characters.length + ' 张角色卡 / ' + this.messages.length + ' 条消息');
    } catch (err) {
      console.warn('[store] ' + this.file + ' 解析失败，按空数据启动：' + err.message);
    }
  }

  _flushNow() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    if (!this._dirty) return;
    this._dirty = false;
    const payload = JSON.stringify({
      seq: this.seq,
      room: this.room,
      characters: this.characters,
      messages: this.messages,
    });
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      this._dirty = true;
      console.error('[store] 写入 ' + this.file + ' 失败：' + err.message);
    }
  }

  _touch() {
    this._dirty = true;
    if (!this._timer) this._timer = setTimeout(() => this._flushNow(), 60);
  }

  /** 进程退出前同步落盘，避免重启丢失最后几十毫秒的写入。 */
  flushNow() {
    this._flushNow();
  }

  async saveState(data) { const r = await super.saveState(data); this._touch(); return r; }
  async insertCharacter(c) { const r = await super.insertCharacter(c); this._touch(); return r; }
  async patchCharacter(id, f) { const r = await super.patchCharacter(id, f); if (r) this._touch(); return r; }
  async deleteCharacter(id) { const r = await super.deleteCharacter(id); if (r) this._touch(); return r; }
  async insertMessage(m) { const r = await super.insertMessage(m); this._touch(); return r; }
  async patchMessage(seq, f) { const r = await super.patchMessage(seq, f); if (r) this._touch(); return r; }
  async deleteMessage(seq) { const r = await super.deleteMessage(seq); if (r) this._touch(); return r; }
}

class PgStore {
  async req(pathAndQuery, opts) {
    const o = opts || {};
    const url = `${SUPABASE_URL}/rest/v1/${pathAndQuery}`;
    const headers = {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      Accept: 'application/json',
    };
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    if (o.prefer) headers.Prefer = o.prefer;
    Object.assign(headers, o.headers || {});

    const res = await fetch(url, {
      method: o.method || 'GET',
      headers,
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`PostgREST ${res.status} ${o.method || 'GET'} ${pathAndQuery} :: ${text.slice(0, 260)}`);
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async loadState() {
    const rows = await this.req(`${T_ROOM}?id=eq.1&select=*`);
    const data = Array.isArray(rows) && rows[0] ? rows[0].data : null;
    const room = normalizeRoom(data || defaultRoom());
    if (!data) await this.saveState(room);
    return room;
  }

  async saveState(data) {
    const room = normalizeRoom(data);
    try {
      await this.req(T_ROOM, {
        method: 'POST',
        body: { id: 1, data: room },
        prefer: 'resolution=merge-duplicates,return=minimal',
      });
    } catch (err) {
      // 兜底：先 PATCH，若行不存在再 POST
      const patched = await this.req(`${T_ROOM}?id=eq.1`, {
        method: 'PATCH',
        body: { data: room },
        prefer: 'return=representation',
      });
      if (!Array.isArray(patched) || !patched.length) {
        await this.req(T_ROOM, { method: 'POST', body: { id: 1, data: room }, prefer: 'return=minimal' });
      }
    }
    return room;
  }

  async listCharacters() {
    const rows = await this.req(`${T_CHAR}?select=*&order=created_at.asc`);
    return Array.isArray(rows) ? rows : [];
  }

  async insertCharacter(c) {
    const rows = await this.req(T_CHAR, {
      method: 'POST',
      body: c,
      prefer: 'return=representation',
    });
    return Array.isArray(rows) && rows[0] ? rows[0] : c;
  }

  async patchCharacter(id, fields) {
    const rows = await this.req(`${T_CHAR}?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: fields,
      prefer: 'return=representation',
    });
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  async deleteCharacter(id) {
    const rows = await this.req(`${T_CHAR}?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      prefer: 'return=representation',
    });
    return Array.isArray(rows) && rows.length > 0;
  }

  async listMessages(since) {
    const from = Number(since) || 0;
    const filter = from > 0 ? `&seq=gt.${from}` : '';
    const PAGE = 1000;
    const out = [];
    let offset = 0;

    // 分页拉取：PostgREST 默认可能限制单次返回行数，长团日志不能截断
    for (;;) {
      const rows = await this.req(`${T_MSG}?select=*&order=seq.asc&limit=${PAGE}&offset=${offset}${filter}`);
      if (!Array.isArray(rows) || !rows.length) break;
      out.push(...rows);
      if (rows.length < PAGE) break;
      offset += PAGE;
    }
    return out;
  }

  async insertMessage(m) {
    const rows = await this.req(T_MSG, {
      method: 'POST',
      body: m,
      prefer: 'return=representation',
    });
    return Array.isArray(rows) && rows[0] ? rows[0] : m;
  }

  async patchMessage(seq, fields) {
    const rows = await this.req(`${T_MSG}?seq=eq.${Number(seq)}`, {
      method: 'PATCH',
      body: fields,
      prefer: 'return=representation',
    });
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  async deleteMessage(seq) {
    const rows = await this.req(`${T_MSG}?seq=eq.${Number(seq)}`, {
      method: 'DELETE',
      prefer: 'return=representation',
    });
    return Array.isArray(rows) && rows.length > 0;
  }

  /* ---- 与 MemoryStore 相同的只读接口（数据库版不做内存缓存，直接查） ---- */
  async getMaxSeq() {
    const rows = await this.req(`${T_MSG}?select=seq&order=seq.desc&limit=1`);
    return Array.isArray(rows) && rows[0] ? Number(rows[0].seq) || 0 : 0;
  }

  async getMessage(seq) {
    const rows = await this.req(`${T_MSG}?select=*&seq=eq.${Number(seq)}&limit=1`);
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  async getCharsViewJson() {
    return JSON.stringify((await this.listCharacters()).map(characterView));
  }

  async getRoomJson(isDm) {
    const room = await this.loadState();
    if (isDm) return JSON.stringify(room);
    const copy = Object.assign({}, room);
    delete copy.gmNotes;
    if (copy.combat) {
      copy.combat = Object.assign({}, copy.combat);
      delete copy.combat.plotKill;
    }
    return JSON.stringify(copy);
  }
}

const store = USE_DB ? new PgStore() : new FileStore(STORE_FILE);
const { createDuel } = require('./duel.server');
const { createDuelSettlement } = require('./duel.settlement');
const duel = createDuel(store, { settle: createDuelSettlement({ store, appendMessage, normalizeCharacter }) });
const DM_IMAGE_DIR = path.join(STORE_DIR, 'dm-images');

/* ---------------- 账号名归一：⭕️maru⭕️ → maru ----------------
 * 这个玩家名带两个圆圈 emoji，手打极易输错。统一成纯字母 maru。
 * 三处一起做：① 所有请求入口的账号字段归一（防旧名回流）
 *             ② 启动时把历史存档里的旧名迁移掉
 *             ③ 前端 sessionStorage 里的账号也归一（见 index.html）
 */
const MARU_OLD = '\u2B55\uFE0Fmaru\u2B55\uFE0F';
const MARU_NEW = 'maru';
function canonAccount(v) {
  const s = String(v == null ? '' : v);
  return s === MARU_OLD ? MARU_NEW : s;
}
const IDENTITY_KEYS = new Set(['sender', 'clientId', 'ownerClientId', 'owner', 'audience', 'playerName']);
function canonFields(obj, depth) {
  if (!obj || typeof obj !== 'object' || (depth || 0) > 12) return;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (IDENTITY_KEYS.has(k)) {
      if (typeof v === 'string') {
        const nv = canonAccount(v);
        if (nv !== v) obj[k] = nv;
      } else if (Array.isArray(v)) obj[k] = v.map(canonAccount);
    } else if (v && typeof v === 'object') {
      canonFields(v, (depth || 0) + 1);
    }
  }
}
function canonBody(body) { canonFields(body, 0); }
async function migrateMaruNames() {
  if (USE_DB) return 0;
  let n = 0;
  const count = () => {
    let c = 0;
    const walk = (v, d) => {
      if (typeof v === 'string') { if (canonAccount(v) !== v) c += 1; return; }
      if (!v || typeof v !== 'object' || d > 12) return;
      if (Array.isArray(v)) { for (const x of v) walk(x, d + 1); return; }
      for (const k of Object.keys(v)) {
        if (IDENTITY_KEYS.has(k)) walk(v[k], d + 1);
        else if (v[k] && typeof v[k] === 'object') walk(v[k], d + 1);
      }
    };
    walk(store.room, 0);
    walk(store.characters, 0);
    walk(store.messages, 0);
    return c;
  };
  n = count();
  canonFields(store.room, 0);
  for (const c of store.characters) canonFields(c, 0);
  for (const m of store.messages) canonFields(m, 0);
  /* 存档里的名牌 / 报名池 / 定向名单等身份字段都改到了，正文里的普通文字不动 */
  if (n) {
    // 直接改内存里的数组/对象不会触发 FileStore 的 _touch() 标脏，
    // 必须手动标脏再强制落盘，否则重启后旧名会从磁盘复活。
    if (typeof store._touch === 'function') store._touch();
    else if ('_dirty' in store) store._dirty = true;
    if (typeof store.flushNow === 'function') store.flushNow();
  }
  return n;
}

/* =========================================================================
 * 六、业务处理
 * ========================================================================= */

function messageChannel(m) {
  return m && m.channel ? m.channel : 'main';
}

/* 频道级主持人：每个频道各有一个 dm（{clientId,name} 或 null） */
function channelDm(room, channel) {
  const ch = (room.channels || []).find((c) => c.id === (channel || 'main'))
    || (room.channels || [])[0];
  return ch && ch.dm ? ch.dm : null;
}
/* 主持人标签口径：主持人用自己玩家名的角色、或 NPC / 怪谈（unknown）的角色时带主持人标签；
   代别的真人玩家名的角色时不带。主持人权限仍按 sender === dmId 判定。 */
function gmTagOf(sender, dmId, speaker) {
  if (!dmId || String(sender || '') !== dmId) return false;
  if (!speaker || !speaker.ownerClientId) return true;
  const owner = String(speaker.ownerClientId);
  return owner === dmId || owner === 'npc' || owner === 'unknown' || Boolean(speaker.isNpc);
}
/* 优先按频道取主持人；没指定频道时退回主频道（兼容旧调用） */
function dmIdOf(room, channel) {
  const dm = channel ? channelDm(room, channel) : (room.channels[0] && room.channels[0].dm);
  return dm ? dm.clientId : null;
}
/* 这个 clientId 是不是某个频道的主持人；返回主持的频道 id 列表 */
function dmChannelsOf(room, clientId) {
  const out = [];
  for (const c of (room.channels || [])) if (c.dm && c.dm.clientId === clientId) out.push(c.id);
  return out;
}

function messageOrder(a, b) {
  const pa = a.pos == null ? a.seq : a.pos;
  const pb = b.pos == null ? b.seq : b.pos;
  if (pa !== pb) return pa - pb;
  return (a.seq || 0) - (b.seq || 0);
}

/** 可见性裁剪（服务端强制） */
function canSee(msg, me, dmId) {
  const vis = msg.visibility || 'all';
  if (vis === 'all') return true;
  if (!me) return false;
  if (msg.sender === me) return true;
  if (dmId && me === dmId) return true;
  const aud = Array.isArray(msg.audience) ? msg.audience : [];
  return aud.includes(me);
}

/** 暗骰：非主持人只能看到「有人暗骰了」，点数一律剥掉，防止从接口里偷看 */
function maskDarkRoll(m) {
  const meta = m.meta && typeof m.meta === 'object' ? m.meta : null;
  if (!meta || !meta.dark) return m;
  const who = String(meta.characterName || m.author || '有人');
  return Object.assign({}, m, {
    text: `${who} 进行了一次暗骰`,
    meta: {
      type: meta.type || 'dice',
      dark: true,
      gm: meta.gm,
      characterName: who,
      characterId: meta.characterId || '',
      avatar: meta.avatar || '',
    },
  });
}

function canEditCharacter(char, me, dmId) {
  if (!me) return false;
  if (char.ownerClientId && char.ownerClientId === me) return true;
  if (dmId && me === dmId) return true;
  if (!char.ownerClientId && dmId && me === dmId) return true;
  return false;
}

/** 语法自动识别，服务端权威判定（优先于按钮） */
/* ---------------------------------------------------------------------
 * 行内语法解析（服务端权威）
 *   #动作 / *动作        → 动作（一个标记就够；成对写时去掉收尾的 *）
 *   （场外） / (场外)    → 皮下
 *   其余文字             → 按当前选中的类型（默认 角色说话）
 *
 * 一条输入里出现多个标记时，拆成多条消息依次发出：
 *   "测试 #123 （什么）" → [角色]测试 / [动作]123 / [皮下]什么
 *
 * 为避免误伤（2*3、C#），* 和 # 只有在「开头」或「前面是空格/标点/右括号」时才算标记；
 * 左右括号永远算标记。
 * ------------------------------------------------------------------- */
/* 第二人格：目前只对罗明这张卡开放 */
const ALT_CHAR_ID = 'gd-mxea64z29610c7ef';
const MARKER_BOUNDARY = /[\s，。！？；：、,.!?;:）)」』】]/;

function isMarkerAt(text, i) {
  const ch = text[i];
  if (ch === '（' || ch === '(') return true;
  if (ch === '【') return true;
  if (ch !== '*' && ch !== '#') return false;
  if (i === 0) return true;
  return MARKER_BOUNDARY.test(text[i - 1]);
}

function parseSegments(text, defaultKind, altEnabled) {
  const raw = String(text == null ? '' : text);
  const segs = [];
  let buf = '';
  let i = 0;

  const flush = () => {
    const t = buf.trim();
    if (t) segs.push({ kind: defaultKind, text: t });
    buf = '';
  };

  while (i < raw.length) {
    const ch = raw[i];

    // {1d20+3} 这类行内骰当作整体，内部不参与分段
    if (ch === '{') {
      const end = raw.indexOf('}', i + 1);
      if (end !== -1) {
        buf += raw.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }

    if ((ch === '*' || ch === '#') && isMarkerAt(raw, i)) {
      flush();
      let j = i + 1;
      while (j < raw.length) {
        if (raw[j] === '{') {
          const e = raw.indexOf('}', j + 1);
          if (e !== -1) { j = e + 1; continue; }
        }
        if (isMarkerAt(raw, j)) break;
        j += 1;
      }
      let body = raw.slice(i + 1, j).trim();
      if (ch === '*' && body.endsWith('*')) body = body.slice(0, -1).trim();
      if (body) segs.push({ kind: 'emote', text: body });
      i = j;
      continue;
    }

    if (ch === '（' || ch === '(') {
      flush();
      const close = ch === '（' ? '）' : ')';
      const end = raw.indexOf(close, i + 1);
      const stop = end === -1 ? raw.length : end;
      const body = raw.slice(i + 1, stop).trim();
      if (body) segs.push({ kind: 'ooc', text: body });
      i = stop + 1;
      continue;
    }

    /* 第二人格：罗明卡在自动识别下，【…】里的当「第二人格发言」拆出来 */
    if (altEnabled && ch === '【') {
      flush();
      const end = raw.indexOf('】', i + 1);
      const stop = end === -1 ? raw.length : end;
      const body = raw.slice(i + 1, stop).trim();
      if (body) segs.push({ kind: 'alt', text: body, alt: true });
      i = stop + 1;
      continue;
    }

    buf += ch;
    i += 1;
  }

  flush();

  if (!segs.length) {
    const t = raw.trim();
    if (t) segs.push({ kind: defaultKind, text: t });
  }

  return segs.slice(0, 30);
}

/**
 * 消息类型：
 *   auto            —— 自动：按 `*动作` / `#动作` / `（皮下）` 标记拆分（默认）
 *   ic/emote/ooc    —— 显式指定：整条按这个类型发，标记原样保留、不拆分
 */
const MESSAGE_KINDS = ['auto', 'ic', 'emote', 'ooc', 'alt'];

function normalizeKind(kind) {
  const k = String(kind || '').trim();
  return MESSAGE_KINDS.includes(k) ? k : 'auto';
}

function buildSegments(text, kind, altEnabled) {
  const raw = String(text == null ? '' : text);
  if (kind === 'auto') return parseSegments(raw, 'ic', altEnabled);

  // 显式类型：不识别标记，一个字符都不改
  const one = raw.trim();
  return one ? [{ kind, text: one }] : [];
}

/* ---- 行内骰 {1d20+3}（模仿 boluo 的行内表达式） ---- */

/** 只扫描不结算，用于输入预览 */
function scanInline(text) {
  const raw = String(text || '');
  const out = [];
  const re = /\{([^{}]{1,40})\}/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const expr = m[1].trim();
    let valid = true;
    try { parseDice(expr); } catch { valid = false; }
    out.push({ start: m.index, len: m[0].length, expr, valid });
  }
  return out;
}

/** 发送时结算，结果写进 meta.inline */
function rollInline(text) {
  return scanInline(text)
    .filter((x) => x.valid)
    .map((x) => {
      const rolled = rollExpression(x.expr, 'normal');
      return {
        start: x.start,
        len: x.len,
        expr: rolled.parsed.text,
        total: rolled.total,
        rolls: rolled.rolls[0],
        detail: rolled.detail,
      };
    });
}

const KIND_LABEL = {
  ic: '游戏内',
  emote: '动作',
  ooc: '场外',
  roll: '掷骰',
  system: '系统',
  combat: '战斗',
};

function exportLabel(msg) {
  const kind = msg.kind || 'ic';
  if (kind === 'ic') return msg.role === 'dm' ? '叙述' : '游戏内';
  return KIND_LABEL[kind] || '游戏内';
}

/**
 * 若请求带了 characterId，且该角色确实属于这个账号（或请求者是主持人），
 * 就以角色卡为准 —— 作者名与头像由服务端决定，客户端改不了。
 */
async function resolveSpeaker(body) {
  const cid = String(body.characterId || '').trim();
  if (!cid) return null;

  const sender = String(body.sender || '');
  const list = await store.listCharacters();
  const char = list.find((c) => c.id === cid);
  if (!char) return null;

  const room = await store.loadState();
  /* 按频道取主持人：NPC 卡归主持人共用，不能用旧的全局 room.dm（多频道下常为 null） */
  const dmId = dmIdOf(room, String(body.channel || '')) || (room.channels[0] && room.channels[0].dm ? room.channels[0].dm.clientId : null);
  const senderIsDm = Boolean(dmId && sender === dmId) || dmChannelsOf(room, sender).length > 0;
  if (char.ownerClientId !== sender && !senderIsDm) return null;
  /* NPC 卡只有主持人能用 */
  if (char.isNpc && !senderIsDm) return null;

  return char;
}

async function appendMessage(payload) {
  const room = await store.loadState();
  const channel = payload.channel || 'main';

  const all = await store.listMessages(0);
  const inChannel = all.filter((m) => messageChannel(m) === channel);
  const maxPos = inChannel.reduce((acc, m) => Math.max(acc, m.pos == null ? m.seq : m.pos), 0);

  const dmId = room.dm ? room.dm.clientId : null;

  let visibility = payload.visibility || 'all';
  let audience = Array.isArray(payload.audience) ? payload.audience.map(String) : [];

  if (visibility === 'dm') {
    audience = dmId ? [dmId] : [];
  } else if (visibility === 'direct') {
    // 任何人都可以定向，只是被选中的人（和主持人）能看到
    audience = audience.filter((id) => id && id !== payload.sender);
    if (!audience.length) {
      visibility = 'dm';
      audience = dmId ? [dmId] : [];
    }
  } else {
    visibility = 'all';
    audience = [];
  }

  const row = {
    kind: payload.kind || 'ic',
    author: String(payload.author || '—').slice(0, 40),
    role: payload.role || 'player',
    text: String(payload.text || '').slice(0, 6000),
    meta: payload.meta || {},
    sender: String(payload.sender || ''),
    visibility,
    audience,
    channel,
    pos: maxPos + 1,
    created_at: nowISO(),
  };

  return store.insertMessage(row);
}

async function systemMessage(text, channel) {
  return appendMessage({
    kind: 'system',
    author: '系统',
    role: 'system',
    text,
    visibility: 'all',
    audience: [],
    sender: '',
    channel: channel || 'main',
  });
}

/* ------------------------------ 角色卡 ------------------------------ */

async function createCharacter(body) {
  const me = String(body.clientId || body.ownerClientId || '');
  /* 只有主持人可以把卡标记成 NPC（按频道判断，兼容旧的全局 room.dm） */
  const room = await store.loadState();
  const isDmUser = dmChannelsOf(room, me).length > 0 || Boolean(room.dm && room.dm.clientId === me);
  const char = normalizeCharacter(
    Object.assign({}, body, {
      owner: displayId(me),
      ownerClientId: me,
      isNpc: Boolean(body.isNpc && isDmUser),
    }),
  );
  /* 怪啖规则：建卡时把 BUFF 的 HP 加成计入上限（基础 8 + BUFF 加成） */
  if (char.buff) {
    const baseMax = clampInt(body.maxHp === undefined || body.maxHp === null || body.maxHp === '' ? 8 : Number(body.maxHp), 1, 9999, 8);
    char.maxHp = clampInt(baseMax + buffHpBonus(char.buff), 1, 9999, 8);
    char.hp = char.maxHp;
  }
  const row = Object.assign({}, char, {
    id: uid('c-'),
    created_at: nowISO(),
  });
  const saved = await store.insertCharacter(row);
  await systemMessage(`新建角色卡《${saved.name}》· ${displayId(me)}`);
  return saved;
}

async function updateCharacter(body) {
  const me = String(body.clientId || '');
  const id = String(body.id || '');
  if (!id) throw httpError(400, '缺少角色 id');

  const room = await store.loadState();
  const dmId = room.dm ? room.dm.clientId : null;
  const isDmUser = dmChannelsOf(room, me).length > 0 || Boolean(dmId && me === dmId);
  const list = await store.listCharacters();
  const existing = list.find((c) => c.id === id);
  if (!existing) throw httpError(404, '角色卡不存在');
  if (!canEditCharacter(existing, me, dmId) && !isDmUser) throw httpError(403, '无权修改这张角色卡');

  // 先合并再归一化，避免「只传 hp 把别的字段清零」
  const merged = normalizeCharacter(body, existing);
  /* BUFF 变化：先扣旧 HP 加成，再加新加成，避免反复切换叠加 */
  if (String(merged.buff || '') !== String(existing.buff || '')) {
    const oldBonus = buffHpBonus(existing.buff);
    const newBonus = buffHpBonus(merged.buff);
    const baseMax = Math.max(1, (Number(existing.maxHp) || 1) - oldBonus);
    merged.maxHp = clampInt(baseMax + newBonus, 1, 9999, 1);
    /* 当前 HP 同步保持「离上限的差值」，不因换 BUFF 变成满血或裸奔 */
    const gap = Math.max(0, (Number(existing.maxHp) || 1) - (Number(existing.hp) || 0));
    merged.hp = clampInt(merged.maxHp - gap, -99, merged.maxHp, merged.maxHp);
    /* 换 BUFF 时逆转机会重置：赌徒有 1 次，其他卡没有 */
    merged.reverseUsed = false;
  }
  /* NPC 标记只有主持人能改 */
  if (!isDmUser) merged.isNpc = Boolean(existing.isNpc);
  const updated = await store.patchCharacter(id, merged);
  return updated;
}

/**
 * 主持人面板「数值控制」：对任意角色卡（含 NPC）做 SAN / HP 的 ±1 微调。
 * - 只改角色卡本体；若该角色正在战斗中，同步更新 combat.order 里的对应项，避免两处数值打架。
 * - SAN 限 0-3（归零进入催眠），HP 限 0-maxHp。
 * - 调整会在「当前频道」发一条公告（systemMessage 带 channel，不会广播到别的频道）。
 */
async function adjustCharacterValue(body) {
  const me = String(body.clientId || '');
  const id = String(body.id || '');
  if (!id) throw httpError(400, '缺少角色 id');

  const room = await store.loadState();
  const dmId = room.dm ? room.dm.clientId : null;
  const isDmUser = dmChannelsOf(room, me).length > 0 || Boolean(dmId && me === dmId);
  if (!isDmUser) throw httpError(403, '只有主持人能调整数值');

  const channel = String(body.channel || 'main');
  /* 频道级主持人：若当前频道有专属主持人，必须是本人；退回旧全局 dm 时沿用全局判断 */
  const chDm = channelDm(room, channel);
  if (chDm && String(chDm.clientId || '') !== me) throw httpError(403, '只有当前频道的主持人可以操作');

  const list = await store.listCharacters();
  const c = list.find((x) => x.id === id);
  if (!c) throw httpError(404, '角色卡不存在');

  const field = body.field === 'hp' ? 'hp' : 'san';
  const delta = clampInt(body.delta, -1, 1, 0);
  if (!delta) throw httpError(400, '调整值只能是 +1 或 -1');

  const patch = {};
  let value;
  if (field === 'san') {
    const before = c.san === undefined || c.san === null ? 3 : (Number(c.san) || 0);
    value = Math.max(0, Math.min(3, before + delta));
    patch.san = value;
  } else {
    const before = Number(c.hp) || 0;
    const maxHp = Math.max(1, Number(c.maxHp) || 8);
    value = Math.max(0, Math.min(maxHp, before + delta));
    patch.hp = value;
  }
  const updated = await store.patchCharacter(id, normalizeCharacter(patch, c));

  /* 同步战斗中的对应项（若该角色正在参战）：SAN 归零要一并催眠 */
  const cb = room.combat;
  if (cb && Array.isArray(cb.order)) {
    const entry = cb.order.find((o) => o.kind === 'pc' && String(o.refId) === id);
    if (entry) {
      if (field === 'san') {
        entry.san = value;
        entry.hypnotized = value <= 0;
        if (!entry.hypnotized) entry.slept = false;
      } else {
        entry.hp = value;
      }
      await store.saveState(room);
    }
  }

  const label = field === 'san' ? 'SAN' : 'HP';
  const maxText = field === 'san' ? '/3' : `/${Math.max(1, Number(c.maxHp) || 8)}`;
  await systemMessage(
    `主持人调整：${c.name} ${label} ${delta > 0 ? '+' : ''}${delta}（${label} ${value}${maxText}）`,
    channel,
  );
  return { ok: true, field, value, character: updated };
}

async function deleteCharacter(body) {
  const me = String(body.clientId || '');
  const id = String(body.id || '');
  if (!id) throw httpError(400, '缺少角色 id');

  const room = await store.loadState();
  const dmId = room.dm ? room.dm.clientId : null;
  const list = await store.listCharacters();
  const existing = list.find((c) => c.id === id);
  if (!existing) throw httpError(404, '角色卡不存在');
  if (!canEditCharacter(existing, me, dmId)) throw httpError(403, '无权删除这张角色卡');

  await store.deleteCharacter(id);
  await systemMessage(`删除角色卡《${existing.name}》· ${displayId(me)}`);
  return { ok: true };
}

/* ------------------------------ 背包 ------------------------------ */
function canUseInventory(char, me, dmId) {
  if (!me) return false;
  if (char.ownerClientId && char.ownerClientId === me) return true;
  if (dmId && me === dmId) return true;
  return false;
}

/** 主持人给予道具：把 itemId 加进目标角色卡背包 */
async function inventoryGrant(body) {
  const me = String(body.clientId || '');
  const id = String(body.charId || body.id || '');
  const itemId = String(body.itemId || '');
  const channel = String(body.channel || 'main');
  const qty = clampInt(body.qty, 1, 20, 1);
  const note = String(body.note || '').slice(0, 120);
  if (!id) throw httpError(400, '缺少角色 id');
  if (!ITEM_MAP.has(itemId)) throw httpError(400, '未知的道具');

  const room = await store.loadState();
  /* 频道级主持人鉴权：必须是我主持的频道，才能给这个频道的角色发道具 */
  const dm = channelDm(room, channel);
  const dmId = dm ? String(dm.clientId || '') : '';
  if (!dmId || me !== dmId) throw httpError(403, '只有该频道的主持人可以给予道具');

  const list = await store.listCharacters();
  const c = list.find((x) => x.id === id);
  if (!c) throw httpError(404, '角色卡不存在');

  const inv = Array.isArray(c.inventory) ? c.inventory.slice() : [];
  const idx = inv.findIndex((e) => e && e.itemId === itemId);
  if (idx >= 0) inv[idx] = { itemId, qty: clampInt((Number(inv[idx].qty) || 0) + qty, 1, 99, 1) };
  else {
    if (inv.length >= 20) throw httpError(400, '背包已满（最多 20 格）');
    inv.push({ itemId, qty });
  }
  await store.patchCharacter(id, { inventory: inv });

  const item = ITEM_MAP.get(itemId);
  const who = c.name || displayId(c.ownerClientId);
  const text = `主持人给了 ${who} 一件道具《${item.name}》${qty > 1 ? ` ×${qty}` : ''}${note ? ` · ${note}` : ''}`;
  await appendMessage({
    kind: 'system', author: '系统', role: 'system', text,
    visibility: 'all', audience: [], sender: '', channel,
    meta: { type: 'item_grant', itemId, itemName: item.name, icon: item.icon, qty, charId: id, charName: who, note },
  });
  return { ok: true, inventory: inv };
}

/** 玩家使用道具：本人（或主持人代用）消耗 1 个，发一条使用公告 */
async function inventoryUse(body) {
  const me = String(body.clientId || '');
  const id = String(body.charId || body.id || '');
  const itemId = String(body.itemId || '');
  const channel = String(body.channel || 'main');
  const note = String(body.note || '').slice(0, 120);
  if (!id) throw httpError(400, '缺少角色 id');
  if (!ITEM_MAP.has(itemId)) throw httpError(400, '未知的道具');

  const room = await store.loadState();
  const dm = channelDm(room, channel);
  const dmId = dm ? String(dm.clientId || '') : '';
  const list = await store.listCharacters();
  const c = list.find((x) => x.id === id);
  if (!c) throw httpError(404, '角色卡不存在');
  if (!canUseInventory(c, me, dmId)) throw httpError(403, '只能使用自己角色的道具（主持人可代 NPC 使用）');

  const inv = Array.isArray(c.inventory) ? c.inventory.slice() : [];
  const idx = inv.findIndex((e) => e && e.itemId === itemId);
  if (idx < 0 || (Number(inv[idx].qty) || 0) <= 0) throw httpError(400, '背包里没有这件道具');
  const next = inv.slice();
  const left = (Number(next[idx].qty) || 0) - 1;
  if (left <= 0) next.splice(idx, 1);
  else next[idx] = { itemId, qty: left };
  await store.patchCharacter(id, { inventory: next });

  const item = ITEM_MAP.get(itemId);
  const who = c.name || displayId(c.ownerClientId);
  const text = `${who} 使用了道具《${item.name}》${note ? ` · ${note}` : ''}`;
  await appendMessage({
    kind: 'system', author: '系统', role: 'system', text,
    visibility: 'all', audience: [], sender: '', channel,
    meta: { type: 'item_use', itemId, itemName: item.name, icon: item.icon, charId: id, charName: who, note },
  });
  return { ok: true, inventory: next };
}

/* ------------------------------ 怪啖论坛角色卡同步 ------------------------------ */

/**
 * 从论坛 db.json 读出角色卡。
 * 字段对应：playerName = 玩家名（账号）、archive.realName = 角色名、avatar = 头像。
 * 网名 nickname 明确不用。空角色名 / 玩家名为 unknown 的测试号跳过。
 */
function readForumCards() {
  if (!fs.existsSync(FORUM_DB_PATH)) {
    throw httpError(500, `找不到论坛数据文件：${FORUM_DB_PATH}`);
  }
  const db = JSON.parse(fs.readFileSync(FORUM_DB_PATH, 'utf8'));
  const users = Array.isArray(db.users) ? db.users : [];
  const cards = [];
  let skipped = 0;

  for (const u of users) {
    /* playerName 为空或为 unknown 的账号统一归到 unknown 分组，
       不再丢掉——这类多见于官方号 / 匿名号 / 档案号 */
    const rawName = String(u.playerName || '').trim();
    const playerName = (!rawName || rawName.toLowerCase() === 'unknown') ? 'unknown' : rawName;
    /* 角色名缺失时用论坛昵称兜底，保证 unknown 组也能显示 */
    const charName = String((u.archive && u.archive.realName) || '').trim()
      || String(u.nickname || '').trim();
    if (!u.id || !charName) {
      skipped += 1;
      continue;
    }
    cards.push({
      forumId: String(u.id),
      playerName,
      charName,
      avatar: String(u.avatar || ''),
      faction: String(u.faction || ''),
    });
  }

  return { cards, skipped, users: users.length };
}

/* 论坛表情：直接读论坛 db.json（按 mtime 缓存），图片由 /emoji/<id>.<ext> 转发 */
let emojiCache = { stamp: -1, data: null };

function readForumEmojis() {
  if (!fs.existsSync(FORUM_DB_PATH)) return { groups: [], emojis: [] };
  try {
    const st = fs.statSync(FORUM_DB_PATH);
    if (emojiCache.data && emojiCache.stamp === st.mtimeMs) return emojiCache.data;
    const db = JSON.parse(fs.readFileSync(FORUM_DB_PATH, 'utf8'));
    const groups = (Array.isArray(db.emojiGroups) ? db.emojiGroups : [])
      .map((g) => ({ id: g.id, name: String(g.name || '') }));
    const emojis = (Array.isArray(db.emojis) ? db.emojis : []).map((e) => ({
      id: e.id,
      name: String(e.name || ''),
      groupId: e.groupId,
      ext: path.extname(String(e.file || '')).toLowerCase() || '.webp',
    }));
    const data = { groups, emojis };
    emojiCache = { stamp: st.mtimeMs, data };
    return data;
  } catch {
    return emojiCache.data || { groups: [], emojis: [] };
  }
}

/** 头像副本缩图：头像到处都是小尺寸展示，几百 KB 的原图没意义。
 * >100KB 的 webp 用 cwebp 缩到最长边 256（保持比例），失败就保留原副本。
 * 跨境链路只有 ~1Mbps，2MB 的头像每 10 分钟被重下一次就是灾难。 */
function shrinkAvatar(dest) {
  try {
    const st = fs.statSync(dest);
    if (st.size <= 100 * 1024) return;
    if (path.extname(dest).toLowerCase() !== '.webp') return;
    const tmp = dest + '.small.webp';
    const r = spawnSync('cwebp', ['-resize', '256', '0', '-q', '80', dest, '-o', tmp], { timeout: 15000 });
    if (r.status === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size < st.size) {
      fs.renameSync(tmp, dest);
    } else {
      try { fs.unlinkSync(tmp); } catch {}
    }
  } catch { /* 任何失败都保留原副本，不阻断同步 */ }
}

/** 把论坛头像复制进本项目，返回可直接访问的 /avatars/xxx 路径 */
function copyForumAvatar(forumId, avatarUrl) {
  const rel = String(avatarUrl || '').split('?')[0];
  const file = rel.split('/').pop();
  if (!file) return '';

  const src = path.join(FORUM_AVATAR_DIR, file);
  if (!fs.existsSync(src)) return '';

  try {
    if (!fs.existsSync(AVATAR_DIR)) fs.mkdirSync(AVATAR_DIR, { recursive: true });
    const ext = path.extname(file).toLowerCase() || '.webp';
    /* 用固定文件名（forumId.ext）：历史消息的 meta.avatar 里存的就是这个路径，
       改名会让旧消息的头像全部 404。缓存由 HTTP 头控制。 */
    const destName = forumId + ext;
    const dest = path.join(AVATAR_DIR, destName);

    let needCopy = true;
    try {
      const s = fs.statSync(src);
      const d = fs.statSync(dest);
      /* 缩过的副本一定比源文件小：只要副本不旧于源文件且更小，就视为已处理，
         否则每次同步都会对已缩图重拷重缩（每 20 秒白烧 CPU） */
      if (d.mtimeMs >= s.mtimeMs && (d.size === s.size || d.size < s.size)) needCopy = false;
    } catch { /* 目标不存在 -> 复制 */ }

    if (needCopy) {
      fs.copyFileSync(src, dest);
      shrinkAvatar(dest);
      /* 清掉之前「版本化命名」试验留下的 forumId-xxx 文件 */
      try {
        for (const f of fs.readdirSync(AVATAR_DIR)) {
          if (f.startsWith(forumId + '-')) fs.unlinkSync(path.join(AVATAR_DIR, f));
        }
      } catch { /* 清理失败不影响使用 */ }
    }
    return '/avatars/' + destName;
  } catch {
    return '';
  }
}

/**
 * 幂等同步：id 固定为 gd-<论坛用户id>，重复执行不会产生重复卡。
 * 已存在的卡只刷新「角色名 / 玩家名 / 头像」，绝不覆盖本地填的 DND 数值、备注、状态。
 */
async function syncForumCharacters() {
  const { cards, skipped, users } = readForumCards();
  const existing = await store.listCharacters();
  const byId = new Map(existing.map((c) => [c.id, c]));

  let created = 0;
  let refreshed = 0;
  let unchanged = 0;

  for (const card of cards) {
    const id = 'gd-' + card.forumId;
    const avatar = copyForumAvatar(card.forumId, card.avatar);
    const prev = byId.get(id);

    if (!prev) {
      const char = normalizeCharacter({
        name: card.charName,
        owner: card.playerName,
        ownerClientId: card.playerName,
        avatar,
        maxHp: 8,
        hp: 8,
        notes: '',
      });
      await store.insertCharacter(Object.assign({}, char, { id, created_at: nowISO() }));
      created += 1;
      continue;
    }

    const merged = normalizeCharacter({
      name: card.charName,
      owner: card.playerName,
      ownerClientId: card.playerName,
      avatar: avatar || prev.avatar || '',
    }, prev);

    if (merged.name !== prev.name || merged.owner !== prev.owner || merged.avatar !== prev.avatar) {
      await store.patchCharacter(id, merged);
      refreshed += 1;
    } else {
      unchanged += 1;
    }
  }

  return { users, cards: cards.length, skipped, created, refreshed, unchanged };
}

/* ------------------------------ 折叠 ------------------------------ */

async function foldMessage(body) {
  const seq = Number(body.seq);
  const sender = String(body.sender || '');
  if (!Number.isFinite(seq)) throw httpError(400, '缺少 seq');

  const room = await store.loadState();
  /* 折叠权：该消息所在频道的主持人（未指定频道消息按主频道） */
  const msgCh = (await store.listMessages(0)).find((m) => Number(m.seq) === seq);
  const dmId = dmIdOf(room, msgCh ? messageChannel(msgCh) : 'main');
  if (!dmId || sender !== dmId) throw httpError(403, '只有该频道的主持人可以折叠消息');

  const all = await store.listMessages(0);
  const msg = all.find((m) => Number(m.seq) === seq);
  if (!msg) throw httpError(404, '消息不存在');

  const meta = Object.assign({}, msg.meta || {});
  if (meta.folded) delete meta.folded;
  else meta.folded = true;

  await store.patchMessage(seq, { meta });
  return { ok: true, folded: Boolean(meta.folded) };
}

/* ------------------------------ GM 笔记（只主持人可读） ------------------------------ */

async function setGmNotes(body) {
  const room = await store.loadState();
  const dmId = room.dm ? room.dm.clientId : null;
  if (!dmId || String(body.clientId || '') !== dmId) throw httpError(403, '只有主持人能写 GM 笔记');
  room.gmNotes = String(body.text || '').slice(0, 6000);
  await store.saveState(room);
  return { gmNotes: room.gmNotes };
}

/* ------------------------------ 房间公告 ------------------------------ */

async function setAnnouncement(body) {
  const room = await store.loadState();
  const dmId = room.dm ? room.dm.clientId : null;
  const sender = String(body.clientId || '');
  if (!dmId || sender !== dmId) throw httpError(403, '只有主持人能改公告');

  const text = String(body.text || '').trim().slice(0, 600);
  room.announcement = text ? { text, by: displayId(sender), at: nowISO() } : null;
  await store.saveState(room);
  if (text) await systemMessage('主持人更新了房间公告');
  return { announcement: room.announcement };
}

/* ------------------------------ 自由掷骰 ------------------------------ */

async function doDamage(body) {
  const mode = body.mode === 'adv' || body.mode === 'dis' ? body.mode : 'normal';
  const rolled = rollExpression(body.expr, mode);

  /* 骰子用途：只有调查骰 / 战斗骰，不传按战斗骰。序章 BUFF 的 DC 减免只按用途生效 */
  const usage = rollUsage(body.usage);
  const speaker = await resolveSpeaker(body);
  const buff = speaker ? getBuff(speaker) : null;
  const dcMod = buffDcMod(speaker, usage);

  /* 可选 DC：填了就顺便判个成功/失败；DC 减免后最低 1 */
  const dcBase = (body.dc == null || body.dc === '') ? null : clampInt(body.dc, 1, 60, 15);
  const dc = dcBase == null ? null : Math.max(1, dcBase + dcMod);
  const success = dc == null ? null : rolled.total >= dc;
  /* 主持人掷的骰子也要带主持人标记，前端才会显示主持人样式（按该频道的主持人） */
  const room = await store.loadState();
  const dmForDice = channelDm(room, String(body.channel || '') || 'main');
  const dmId = dmForDice ? String(dmForDice.clientId || '') : '';
  const byDm = Boolean(dmId && String(body.sender || '') === dmId);
  /* 掷骰主持人标签与发言同一口径：自己玩家名 / NPC / 怪谈都带，代别的真人玩家不带 */
  const gmTag = gmTagOf(body.sender, dmId, speaker);

  /* 公开掷骰也受战斗发言规则管：没轮到你就别在场上掷骰 */
  if (speaker && !byDm && (body.visibility || 'all') === 'all') {
    const blocked = combatSpeechBlock(room, body.channel || 'main', speaker.id);
    if (blocked) throw httpError(403, blocked);
  }

  const useCn = rollUsageCn(usage);
  const dcTxt = dcBase == null
    ? ''
    : (dcMod ? ` · DC ${dcBase}→${dc}（${buff.name} ${dcMod}）` : ` · DC ${dc}`)
      + ` · ${success ? '成功' : '失败'}`;

  const msg = await appendMessage({
    kind: 'roll',
    author: speaker ? speaker.name : String(body.author || '—'),
    role: speaker ? 'pc' : (body.role || 'player'),
    text: `${useCn}骰 · ${rolled.parsed.text} = ${rolled.total}${rolled.mode !== 'normal' ? `（${rolled.mode === 'adv' ? '优势' : '劣势'}）` : ''}${dcTxt}`,
    sender: String(body.sender || ''),
    channel: body.channel || 'main',
    visibility: body.visibility || 'all',
    audience: body.audience || [],
    meta: {
      type: 'dice',
      gm: gmTag,
      dark: Boolean(body.dark && byDm),
      characterId: speaker ? speaker.id : '',
      avatar: speaker ? (speaker.avatar || '') : '',
      expr: rolled.parsed.text,
      flat: rolled.parsed.flat || 0,
      mode: rolled.mode,
      rolls: rolled.rolls,
      totals: rolled.totals,
      total: rolled.total,
      detail: rolled.detail,
      usage,
      dcBase,
      dcMod,
      dcBuff: dcMod ? buff.name : '',
      dc,
      success,
    },
  });

  return { message: msg, result: rolled };
}

/* ------------------------- 骰子邀请（从回合战斗拆出的独立小功能） -------------------------
 * 与 room.combat 完全无关：不要求开战、不改先攻顺序、不占回合。
 * 主持人点名一位玩家掷骰（掷骰判定 / 拼点），可设 DC、调查/战斗骰、给玩家加值减值。
 * 拼点时主持人也参与：主持人的骰在发邀请时定好并掷出，玩家掷 1d6 + BUFF 比大小。
 * 每条邀请只掷一次；被邀请者本人或该频道主持人可掷（代掷）。
 */
/** 发骰子邀请需要本频道主持人，但不依赖战斗是否存在 */
async function requireChannelDm(body) {
  const room = await store.loadState();
  const chId = String((body && body.channel) || '') || (room.channels[0] ? room.channels[0].id : 'main');
  const dm = channelDm(room, chId);
  const dmId = dm ? String(dm.clientId || '') : '';
  if (!dmId) throw httpError(403, '还没有主持人，先认领主持人');
  if (String(body.clientId || '') !== dmId) throw httpError(403, '只有该频道的主持人可以发骰子邀请');
  return room;
}

/** 主持人发一张骰子邀请卡给一位玩家 */
async function diceInviteSend(body) {
  await requireChannelDm(body);
  const channel = String(body.channel || 'main');
  const mode = body.mode === 'contest' ? 'contest' : 'check';
  const usage = rollUsage(body.usage);
  const label = String(body.label || '').trim().slice(0, 24);
  const mod = clampInt(body.mod, -20, 20, 0);
  /* 支持勾选多名玩家：targetRefIds 数组；兼容旧的单选 targetRefId */
  let targetIds = [];
  if (Array.isArray(body.targetRefIds)) targetIds = body.targetRefIds.map((x) => String(x || '')).filter(Boolean);
  else if (body.targetRefId) targetIds = [String(body.targetRefId)];
  targetIds = [...new Set(targetIds)].slice(0, 20);
  /* 一个都不选 = 公开邀请：谁报名谁参加 */
  const openInvite = !targetIds.length;

  const characters = await store.listCharacters();
  const targets = openInvite ? [] : targetIds.map((id) => {
    const t = characters.find((c) => String(c.id) === id);
    if (!t) throw httpError(404, '角色卡不存在');
    return {
      refId: String(t.id),
      name: String(t.name || '玩家'),
      owner: String(t.ownerClientId || ''),
    };
  });

  const meta = {
    type: 'dice_invite',
    mode,
    label: label || (mode === 'contest' ? '拼点' : '掷骰判定'),
    usage,
    mod,
    open: openInvite,
    target: targets[0] || null,
    targets,
    gm: true,
  };

  if (mode === 'check') {
    meta.dc = (body.dc == null || body.dc === '') ? null : clampInt(body.dc, 1, 60, 6);
  } else {
    /* 主持人（我方）的骰：发邀请时就定好并掷出，写进卡里 */
    const sys = sysDiceSpec(body);
    const rolled = rollSysDice(sys);
    meta.sysDice = sys;
    meta.sysMod = sys.mod;
    meta.sysRolls = rolled.rolls;
    meta.sysTotal = rolled.total;
  }

  const whoText = openInvite ? '自由报名' : (targets.length === 1 ? targets[0].name : targets.map((t) => t.name).join('、'));
  const text = mode === 'contest'
    ? `${meta.label} · 邀请 ${whoText} 拼点（主持人 ${sysDiceText(meta.sysDice)}）`
    : `${meta.label} · 邀请 ${whoText} 掷${rollUsageCn(usage)}骰${meta.dc ? ` · DC ${meta.dc}` : ''}`;

  const msg = await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text,
    sender: String(body.clientId || ''),
    channel,
    visibility: 'all',
    meta,
  });
  return { seq: msg.seq, target: meta.target };
}

/** 被邀请者（或主持人代掷）在邀请卡上掷一次 */
async function diceInviteRoll(body) {
  const seq = Number(body.seq);
  const me = String(body.clientId || '');
  if (!seq || !me) throw httpError(400, '参数不全');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'dice_invite') throw httpError(404, '这次骰子邀请不存在');
  const meta = inv.meta;
  const channel = messageChannel(inv);

  const room = await store.loadState();
  const dmId = dmIdOf(room, channel) || '';
  const isHost = Boolean(dmId && me === dmId);

  const openInvite = meta.open === true;
  const targets = Array.isArray(meta.targets) && meta.targets.length
    ? meta.targets
    : (meta.target && meta.target.refId ? [meta.target] : []);
  const doneRefs = new Set(
    all.filter((m) => m.meta && m.meta.type === 'dice_result' && Number(m.meta.inviteSeq) === seq)
      .map((m) => String(m.meta.characterId || '')),
  );
  const characters = await store.listCharacters();
  let target, char, owner;
  if (openInvite) {
    /* 公开报名：报名者用自己的角色卡掷；主持人可代掷任意卡 */
    const claimId = String(body.characterId || '');
    if (!claimId) throw httpError(400, '公开邀请需要选一张角色卡报名');
    char = characters.find((c) => String(c.id) === claimId);
    if (!char) throw httpError(404, '用来报名的角色卡不存在');
    owner = String(char.ownerClientId || '');
    if (!isHost && owner !== me) throw httpError(403, '只能用你自己的角色卡报名');
    target = { refId: String(char.id), name: String(char.name || '玩家'), owner };
  } else {
    if (!targets.length) throw httpError(400, '这张邀请没有指定目标');
    const requested = String(body.characterId || '');
    if (requested) {
      target = targets.find((t) => String(t.refId) === requested);
      if (!target) throw httpError(403, '这次邀请不是发给这张角色卡的');
      owner = String(target.owner || '');
      if (!isHost && (!owner || owner !== me)) throw httpError(403, '这次邀请不是发给你的');
    } else if (isHost) {
      /* 主持人代掷：默认挑第一个还没掷过的目标 */
      target = targets.find((t) => !doneRefs.has(String(t.refId))) || targets[0];
      owner = String(target.owner || '');
    } else {
      target = targets.find((t) => String(t.owner || '') === me && !doneRefs.has(String(t.refId)))
        || targets.find((t) => String(t.owner || '') === me);
      if (!target) throw httpError(403, '这次邀请不是发给你的');
      owner = String(target.owner || '');
    }
    char = characters.find((c) => String(c.id) === String(target.refId || ''));
  }
  if (doneRefs.has(String(target.refId || ''))) throw httpError(403, '这次邀请已经掷过了');
  const usage = rollUsage(meta.usage);
  const mod = clampInt(meta.mod, -20, 20, 0);
  const roll = d6();
  const total = roll + mod;

  const result = {
    type: 'dice_result',
    inviteSeq: seq,
    mode: meta.mode,
    label: meta.label || '',
    usage,
    characterId: String(target.refId || ''),
    name: String(target.name || '玩家'),
    roll,
    mod,
    total,
    byHost: isHost,
  };

  let text;
  if (meta.mode === 'contest') {
    const hostTotal = Number(meta.sysTotal) || 0;
    const win = total > hostTotal;
    const tie = total === hostTotal;
    result.sysDice = meta.sysDice;
    result.sysRolls = meta.sysRolls;
    result.sysTotal = hostTotal;
    result.win = win;
    result.tie = tie;
    text = `${target.name} 拼点 ${total} vs 主持人 ${hostTotal} · ${win ? '胜' : tie ? '平' : '负'}`;
  } else {
    const dcBase = meta.dc == null ? null : clampInt(meta.dc, 1, 60, 6);
    const dcMod = char ? buffDcMod(char, usage) : 0;
    const dc = dcBase == null ? null : Math.max(1, dcBase + dcMod);
    const success = dc == null ? null : total >= dc;
    result.dcBase = dcBase;
    result.dcMod = dcMod;
    result.dc = dc;
    result.buffName = dcMod ? (getBuff(char) || {}).name || '' : '';
    result.success = success;
    text = `${target.name} ${rollUsageCn(usage)}骰 ${total}${dc != null ? ` vs DC ${dc} · ${success ? '成功' : '失败'}` : ''}`;
  }

  const msg = await appendMessage({
    kind: 'roll',
    author: result.name,
    role: 'pc',
    text,
    sender: me,
    channel,
    visibility: 'all',
    meta: result,
  });
  return Object.assign({ seq: msg.seq }, result);
}

/* ------------------------------ 战斗 ------------------------------ */

/* ------------------------------ 剧情杀 · SAN ------------------------------ */

/** 给在场 PC 初始化 SAN（开战或开启剧情杀时调用） */
function initSan(room) {
  const cb = room && room.combat;
  if (!cb || !cb.plotKill || !Array.isArray(cb.order)) return;
  for (const o of cb.order) {
    if (o.kind !== 'pc') continue;
    if (o.san === undefined || o.san === null) o.san = 3;
    o.hypnotized = Number(o.san) <= 0;
  }
}

/**
 * 一轮结束：所有在场 PC 各 -1 SAN；归零即被催眠。
 * 返回被扣的名单，交给调用方发一条「SAN -1」的公开提示 ——
 * 玩家看得到 SAN 在掉，但看不到「剧情杀」这个开关/状态本身。
 */
function sanRoundTick(room) {
  const cb = room && room.combat;
  const changed = [];
  if (!cb || !cb.plotKill || !Array.isArray(cb.order)) return changed;
  for (const o of cb.order) {
    if (o.kind !== 'pc' || o.hypnotized) continue;
    if (o.san === undefined || o.san === null) o.san = 3;
    const before = Number(o.san) || 0;
    o.san = Math.max(0, before - 1);
    if (o.san === 0) o.hypnotized = true;
    if (o.san !== before) changed.push({ name: o.name, san: o.san });
  }
  return changed;
}

/** 一轮结束的 SAN 提示文案（不含任何「剧情杀」字眼） */
function sanTickText(round, changed) {
  if (!changed || !changed.length) return '';
  const who = changed.map((c) => `${c.name} ${c.san}/3`).join('、');
  return `第 ${round} 轮 · SAN -1（${who}）`;
}

/** 一键回满：所有在场 PC 的 SAN 回到 3，并解除催眠 */
async function combatSanRefill(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat || !combat.active || !Array.isArray(combat.order) || !combat.order.length) {
    throw httpError(400, '没有进行中的战斗');
  }

  let touched = 0;
  for (const o of combat.order) {
    if (o.kind !== 'pc') continue;
    const before = Number(o.san);
    if (!Number.isFinite(before) || before !== 3) touched += 1;
    o.san = 3;
    o.hypnotized = false;
    o.slept = false;
  }

  /* 角色卡上的 SAN 是常驻值，一起回满 */
  const list = await store.listCharacters();
  for (const o of combat.order) {
    if (o.kind !== 'pc' || !o.refId) continue;
    const c = list.find((x) => x.id === o.refId);
    if (c && Number(c.san) !== 3) {
      await store.patchCharacter(c.id, normalizeCharacter({ san: 3 }, c));
    }
  }

  await store.saveState(room);
  await systemMessage('全员 SAN 回满（3）', body.channel);
  return { combat, touched };
}

/**
 * 剧情杀 · 主动入梦：玩家主动放弃行动，本轮视为无伤通关。
 * 由主持人替玩家点（玩家在 RP 里说「我闭上眼」），只改战斗内状态并同步角色卡 SAN。
 */
async function combatSleep(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat || !combat.active) throw httpError(400, '没有进行中的战斗');
  if (!combat.plotKill) throw httpError(400, '当前战斗没有 SAN 机制');

  const key = String(body.orderId || body.characterId || '');
  const entry = (combat.order || []).find((o) => o.id === key || String(o.refId) === key);
  if (!entry || entry.kind !== 'pc') throw httpError(404, '找不到这个角色');
  if (entry.hypnotized) throw httpError(400, '这个角色已经在沉睡中');

  /* 主动入梦 = 直接进入催眠；SAN 归零后不会再被每回合的 SAN -1 波及 */
  entry.san = 0;
  entry.hypnotized = true;
  entry.slept = true;
  if (Array.isArray(combat.talkers)) combat.talkers = combat.talkers.filter((id) => id !== entry.id);
  if (entry.refId) {
    const chars = await store.listCharacters();
    const c = chars.find((x) => x.id === entry.refId);
    if (c) await store.patchCharacter(c.id, normalizeCharacter({ hp: entry.hp, san: 0 }, c));
  }
  await store.saveState(room);

  await systemMessage(`${entry.name} 闭上眼，陷入了沉睡`, body.channel || combat.channel || 'main');
  /* 全员都入梦了：按无伤通关收场 */
  const ended = await endCombatIfNoPc(room, body.channel || combat.channel || 'main');
  return { name: entry.name, orderId: entry.id, san: 0, combatEnded: ended };
}

/** 受击一次：目标 PC -1 SAN；已催眠的不重复扣 */
function sanHitTick(room, entry) {
  const cb = room && room.combat;
  if (!cb || !cb.plotKill || !entry || entry.kind !== 'pc' || entry.hypnotized) return;
  if (entry.san === undefined || entry.san === null) entry.san = 3;
  entry.san = Math.max(0, Number(entry.san) - 1);
  if (entry.san === 0) entry.hypnotized = true;
}

/** 把战斗顺序里 PC 的 SAN 同步回角色卡（SAN 是常驻数值） */
async function syncSanToCharacters(room) {
  const cb = room && room.combat;
  if (!cb || !cb.plotKill || !Array.isArray(cb.order)) return;
  const list = await store.listCharacters();
  for (const o of cb.order) {
    if (o.kind !== 'pc' || !o.refId || o.san === undefined || o.san === null) continue;
    const c = list.find((x) => x.id === o.refId);
    if (c && Number(c.san) !== Number(o.san)) {
      await store.patchCharacter(c.id, normalizeCharacter({ san: o.san }, c));
    }
  }
}

/** 某张角色卡是否已被催眠（被催眠者不能进行战斗行动） */
function isHypnotized(room, refId) {
  const cb = room && room.combat;
  if (!cb || !cb.plotKill || !Array.isArray(cb.order) || !refId) return false;
  return cb.order.some((o) => o.kind === 'pc' && o.refId === String(refId) && o.hypnotized);
}

/**
 * 战斗发言闸门：战斗中只有「被主持人点名、直到他点下一位之前」的玩家能发言。
 * 返回 null = 可以发言；返回字符串 = 拒绝原因（直接给玩家看）。
 * 窗口：主持人点名（推送本轮 / 下一位轮到你）→ 主持人点下一位/下一轮 关闭。
 */
function combatSpeechBlock(room, channel, charId) {
  const cb = room && room.combat;
  if (!cb || !cb.active || !Array.isArray(cb.order) || !cb.order.length) return null;
  /* BOSS 战是整队一起商量打法，不按先攻逐个点名，所以不限制发言 */
  if (cb.gameMode === 'dream') return null;
  /* 战斗只管自己那个频道：别的频道一律放行，不受禁言 / 点名影响 */
  const ch = String(channel || 'main');
  if (cb.channel && String(cb.channel) !== ch) return null;
  if (!charId) return null;

  const entry = cb.order.find((o) => o.kind === 'pc' && String(o.refId) === String(charId));
  if (!entry) return '战斗进行中，你没有参战，暂时不能发言';
  if (entry.hypnotized) return '你被催眠了，无法发言';

  const talkers = Array.isArray(cb.talkers) ? cb.talkers.map(String) : [];
  if (talkers.length) {
    return talkers.includes(String(entry.id)) ? null : '还没轮到你行动，等主持人点名';
  }

  /* 名单空着（老状态 / 当前行动的是怪物）时，退回先攻顺序的当前行动者 */
  const cur = cb.order[cb.turn];
  if (cur && cur.kind === 'pc' && String(cur.refId) === String(charId)) return null;
  return '还没轮到你行动，等主持人点名';
}

/** 主持人开关剧情杀：开启时初始化 SAN，关闭时清除催眠状态 */
async function combatPlotKill(body) {
  const room = await requireDmForCombat(body);
  /* 剧情杀已下线：不再允许开启；关闭路径保留（清催眠状态） */
  const enabled = false;
  room.combat.plotKill = enabled;
  if (enabled) {
    initSan(room);
  } else if (Array.isArray(room.combat.order)) {
    for (const o of room.combat.order) {
      if (o.kind !== 'pc') continue;
      o.hypnotized = false;
      o.san = undefined;
    }
  }
  await store.saveState(room);
  return { plotKill: enabled };
}

/* =========================================================================
 * 游戏模式 · 伪梦神 BOSS 战
 * 一阶段：每轮最多 5 人出战，每人 1d6 合计 vs 伪梦神 1d20+2d6
 * 二阶段：伪梦神吟诵免疫，召唤两名傀儡信徒（HP 3）；先扛精神攻击，再打傀儡
 * 三阶段：HP 归零、虚弱，每人再掷一次营造氛围，然后收尾 RP
 * ========================================================================= */

const BOSS_PUPPET_NAMES = ['傀儡信徒·甲', '傀儡信徒·乙'];

/** 校验当前确实是进行中的伪梦神 BOSS 战 */
function requireBossOn(room) {
  const cb = room && room.combat;
  const b = cb && cb.boss;
  if (!cb || !cb.active || !b || !b.on) throw httpError(400, '当前不是进行中的伪梦神 BOSS 战');
  return { cb, b };
}

function bossEntryOf(cb, refId) {
  return (cb.order || []).find((o) => o.kind === 'pc' && String(o.refId) === String(refId));
}

/** 把战斗里的 HP 写回角色卡 */
async function syncBossHp(entry) {
  if (!entry || entry.kind !== 'pc' || !entry.refId) return;
  const list = await store.listCharacters();
  const c = list.find((x) => x.id === entry.refId);
  if (!c) return;
  await store.patchCharacter(c.id, normalizeCharacter({ hp: entry.hp }, c));
}

/** 能出战的 PC：参战、活着、没被催眠、不在本轮禁赛名单里 */
function bossReadyPcs(cb, b) {
  const benched = new Set((b.benched || []).map(String));
  return (cb.order || []).filter((o) => o.kind === 'pc' && Number(o.hp) > 0 && !o.hypnotized && !benched.has(String(o.refId)));
}

/** 从「邀请卡 + 已参与记录」里挑出这次该谁行动 */
function pickBossActor(room, all, inv, seq, body, entryType) {
  const me = String(body.clientId || '');
  const dmId = room.dm ? String(room.dm.clientId || '') : '';
  const done = new Set(all
    .filter((m) => m.meta && m.meta.type === entryType && Number(m.meta.inviteSeq) === Number(seq))
    .map((m) => String(m.meta.characterId || '')));
  const targets = Array.isArray(inv.meta.targets) ? inv.meta.targets : [];
  const wantCid = String(body.characterId || '');

  let t = targets.find((x) => String(x.refId) === wantCid && !done.has(String(x.refId)));
  if (!t) t = targets.find((x) => x.owner === me && !done.has(String(x.refId)));
  if (!t && dmId && me === dmId) t = targets.find((x) => !done.has(String(x.refId)));
  return t || null;
}

/** 从 round_entry 列表里按角色取「最后一次」的骰（赌徒再骰后以第二次为准） */
function bestEntryByRef(entries) {
  const m = new Map();
  for (const e of entries || []) {
    const meta = e.meta || {};
    m.set(String(meta.characterId || ''), { roll: Number(meta.roll) || 0, meta });
  }
  return m;
}

/** 切换游戏模式：普通 / 剧情杀 / 伪梦神 BOSS 战 */
async function combatGameMode(body) {
  const room = await requireDmForCombat(body);
  const cb = room.combat;
  /* 游戏模式已下线：无论传什么一律按「普通」处理（旧客户端再点切换也切不进剧情杀/BOSS 战） */
  const mode = 'none';

  cb.gameMode = mode;
  if (mode === 'plotkill') {
    cb.plotKill = true;
    cb.boss = defaultBoss();
    initSan(room);
  } else if (mode === 'dream') {
    /* 关掉剧情杀的 SAN 消耗，但保留「被催眠」这个状态，作为 BOSS 战的前置 */
    cb.plotKill = false;
    cb.boss = cloneBoss();
    cb.boss.on = true;
  } else {
    cb.plotKill = false;
    cb.boss = defaultBoss();
    for (const o of cb.order || []) {
      if (o.kind !== 'pc') continue;
      o.hypnotized = false;
      o.san = undefined;
    }
  }

  await store.saveState(room);
  /* 剧情杀要保持隐形，所以切进/切出它都不发公开提示 */
  if (mode !== 'plotkill') {
    await systemMessage(
      mode === 'dream' ? '游戏模式：伪梦神 BOSS 战' : '游戏模式：普通',
      body.channel || cb.channel || 'main',
    );
  }
  return { gameMode: mode, boss: cb.boss };
}

/** 主持人开关「皮下禁言」：默认关（不禁），只有勾选才禁 */
async function combatOocLock(body) {
  const room = await requireDmForCombat(body);
  room.combat.lockOoc = body.lock === undefined ? false : Boolean(body.lock);
  await store.saveState(room);
  return { lockOoc: room.combat.lockOoc };
}

/** 主持人开关「皮上禁言（角色发言和动作）」：默认关（不禁），只有勾选才禁 */
async function combatIcLock(body) {
  const room = await requireDmForCombat(body);
  room.combat.lockIc = body.lock === undefined ? false : Boolean(body.lock);
  await store.saveState(room);
  return { lockIc: room.combat.lockIc };
}

/** 唤醒判定：主持人定 DC 后推送，被催眠的人自己在卡片上掷 1d6（主持人可代掷） */
async function bossWake(body) {
  const room = await requireDmForCombat(body);
  const { cb, b } = requireBossOn(room);
  const dc = clampInt(body.dc === undefined || body.dc === null ? b.wakeDc : body.dc, 1, 6, 4);
  b.wakeDc = dc;

  const hyp = (cb.order || []).filter((o) => o.kind === 'pc' && o.hypnotized);
  if (!hyp.length) throw httpError(400, '现在没有人被催眠');

  /* 主持人保留「我直接替他们掷」的权力：auto = 当场把还催眠的人全部掷一遍，不限次数 */
  if (body.auto) {
    const rows = hyp.map((o) => {
      const roll = d6();
      const ok = roll >= dc;
      if (ok) o.hypnotized = false;
      return { name: o.name, refId: o.refId || '', roll, ok };
    });
    await store.saveState(room);

    await appendMessage({
      kind: 'roll',
      author: '主持人',
      role: 'gm',
      text: `唤醒判定 · DC ${dc} · ${rows.filter((r) => r.ok).length}/${rows.length} 人清醒（主持人代掷）`,
      sender: String(body.clientId || ''),
      channel: body.channel || cb.channel || 'main',
      visibility: 'all',
      meta: { type: 'boss_wake', combatId: cb.id || '', dc, rows, auto: true, gm: true },
    });
    return { rows, dc, auto: true };
  }

  const characters = await store.listCharacters();
  const targets = hyp.map((o) => {
    const c = characters.find((x) => x.id === o.refId);
    return {
      refId: String(o.refId || ''),
      name: o.name,
      owner: c ? String(c.ownerClientId || '') : '',
    };
  });

  const msg = await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: `唤醒判定 · DC ${dc} · 等 ${targets.length} 人自己掷`,
    sender: String(body.clientId || ''),
    channel: body.channel || cb.channel || 'main',
    visibility: 'all',
    meta: { type: 'boss_wake_invite', combatId: cb.id || '', dc, targets, gm: true },
  });
  b.wakeSeq = Number(msg.seq) || 0;
  await store.saveState(room);
  return { seq: b.wakeSeq, dc, targets };
}

/** 玩家自己掷唤醒骰：1d6 ≥ DC 就解除催眠（主持人点名字后面的「代掷」则是代人掷） */
async function bossWakeRoll(body) {
  const me = String(body.clientId || '');
  const seq = Number(body.seq) || 0;
  const room = await store.loadState();
  const { cb, b } = requireBossOn(room);

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'boss_wake_invite') throw httpError(404, '这次唤醒判定不存在');

  const t = pickBossActor(room, all, inv, seq, body, 'boss_wake_roll');
  if (!t) throw httpError(403, '你不在这次名单里，或者已经掷过了');

  const dc = Number(inv.meta.dc) || 4;
  const roll = d6();
  const ok = roll >= dc;
  const entry = bossEntryOf(cb, t.refId);
  if (ok && entry) entry.hypnotized = false;
  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: t.name,
    text: `${t.name} 唤醒判定 ${roll} vs DC ${dc} · ${ok ? '清醒了' : '仍被催眠'}`,
    sender: me,
    channel: messageChannel(inv),
    visibility: 'all',
    meta: {
      type: 'boss_wake_roll',
      combatId: cb.id || '',
      inviteSeq: seq,
      characterId: t.refId,
      name: t.name,
      roll,
      ok,
      dc,
    },
  });

  /* 全员掷完：补一张汇总卡，方便回头查 */
  const after = await store.listMessages(0);
  const done = new Set(after
    .filter((m) => m.meta && m.meta.type === 'boss_wake_roll' && Number(m.meta.inviteSeq) === seq)
    .map((m) => String(m.meta.characterId || '')));
  const targets = Array.isArray(inv.meta.targets) ? inv.meta.targets : [];
  if (targets.length && targets.every((x) => done.has(String(x.refId)))) {
    const rows = targets.map((x) => {
      const g = after.find((m) => m.meta && m.meta.type === 'boss_wake_roll'
        && Number(m.meta.inviteSeq) === seq && String(m.meta.characterId) === String(x.refId));
      return {
        name: x.name,
        refId: x.refId,
        roll: g ? Number(g.meta.roll) || 0 : 0,
        ok: Boolean(g && g.meta.ok),
      };
    });
    await appendMessage({
      kind: 'roll',
      author: '主持人',
      role: 'gm',
      text: `唤醒判定 · DC ${dc} · ${rows.filter((r) => r.ok).length}/${rows.length} 人清醒`,
      sender: String(room.dm ? room.dm.clientId || '' : ''),
      channel: messageChannel(inv),
      visibility: 'all',
      meta: { type: 'boss_wake', combatId: cb.id || '', dc, rows, gm: true },
    });
  }

  return { roll, ok, dc, name: t.name };
}

/** 一阶段：推送本轮出战名单（最多 5 人） */
async function bossStage1Round(body) {
  const room = await requireDmForCombat(body);
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 1) throw httpError(400, '伪梦神已经不在第一阶段');

  const all = await store.listMessages(0);
  const invites = all.filter((m) => m.meta
    && (m.meta.type === 'boss_invite' || (m.meta.type === 'round_invite' && m.meta.boss))
    && String(m.meta.combatId || '') === String(cb.id || ''));
  const lastInv = invites.length ? invites[invites.length - 1] : null;

  /* 上一轮还没结算就别推下一轮，免得轮次和结算串在一起 */
  if (lastInv && !all.some((m) => m.meta && m.meta.type === 'boss_result'
    && Number(m.meta.inviteSeq) === Number(lastInv.seq))) {
    throw httpError(400, '这一轮还没结算，先点「结算本轮」');
  }

  /* 全员无法作战（都倒下或被催眠）→ 直接判全员失败收场 */
  const anyoneAble = (cb.order || []).some((o) => o.kind === 'pc' && Number(o.hp) > 0 && !o.hypnotized);
  if (!anyoneAble) {
    const ended = await endCombatIfNoPc(room, body.channel || cb.channel);
    return { ended: Boolean(ended), round: b.round };
  }

  /* 每推送一次算一轮；上一轮判下的禁赛只禁一轮，到这里自动解除 */
  if (lastInv) {
    b.round += 1;
    if (b.benchedRound && b.round > b.benchedRound + 1) {
      b.benched = [];
      b.benchedRound = 0;
    }
  }

  const ids = Array.isArray(body.orderIds) && body.orderIds.length
    ? new Set(body.orderIds.map(String))
    : null;
  const pickable = (b2) => bossReadyPcs(cb, b2).filter((o) => !ids || ids.has(o.id) || ids.has(String(o.refId)));

  let pool = pickable(b);
  if (!pool.length) {
    /* 上一轮整队都输了、全员禁赛：这一轮自动解禁，别把进度卡死 */
    b.benched = [];
    b.benchedRound = 0;
    pool = pickable(b);
  }
  if (!pool.length) throw httpError(400, '没有可出战的角色（被催眠，或本轮禁赛）');
  const picked = pool.slice(0, 5);

  b.standby = picked.map((o) => String(o.refId || '')).filter(Boolean);
  const targets = picked.map((o) => ({
    refId: String(o.refId || ''),
    name: o.name,
    owner: String(o.ownerClientId || ''),
  }));

  const msg = await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: `第 ${b.round} 轮 · 小队拼点 · ${targets.length} 人出战`,
    sender: String(body.clientId || ''),
    channel: body.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_invite',
      combatId: cb.id || '',
      round: b.round,
      targets,
      attack: b.attack || '1d20+2d6',
      gm: true,
    },
  });
  b.inviteSeq = Number(msg.seq) || 0;
  await store.saveState(room);
  return { seq: b.inviteSeq, round: b.round, targets };
}

/** 一阶段：玩家自己在卡片上掷 1d6 */
async function bossStage1Join(body) {
  const me = String(body.clientId || '');
  const seq = Number(body.seq) || 0;
  const room = await store.loadState();
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 1) throw httpError(400, '现在不是一阶段');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'boss_invite') throw httpError(404, '这次拼点不存在');

  const t = pickBossActor(room, all, inv, seq, body, 'boss_join');
  if (!t) throw httpError(403, '你不在这次出战名单里，或者已经掷过了');

  const roll = d6();
  await appendMessage({
    kind: 'roll',
    author: t.name,
    text: `${t.name} 掷出 ${roll}`,
    sender: me,
    channel: inv.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_join',
      combatId: cb.id || '',
      inviteSeq: seq,
      characterId: t.refId,
      name: t.name,
      roll,
    },
  });
  return { roll, name: t.name };
}

/** 一阶段结算：小队合计 vs 伪梦神。没掷的人可由主持人代掷（auto=true） */
async function bossSettleTeam(room, cb, b, opts) {
  const targets = Array.isArray(opts.targets) ? opts.targets : [];
  const entries = Array.isArray(opts.entries) ? opts.entries : [];
  const sysTotal = Math.max(0, Number(opts.sysTotal) || 0);
  const sysRolls = Array.isArray(opts.sysRolls) ? opts.sysRolls.map(Number) : [];
  const sysText = String(opts.sysText || b.attack || '1d20+2d6');

  const best = bestEntryByRef(entries);
  const rows = targets.map((t) => {
    const got = best.get(String(t.refId));
    return {
      name: t.name,
      refId: String(t.refId || ''),
      roll: got ? got.roll : d6(),
      auto: !got,
    };
  });
  const playerSum = rows.reduce((a, r) => a + r.roll, 0);
  const win = playerSum > sysTotal;
  const tie = playerSum === sysTotal;
  const lines = [];

  if (win) {
    b.hp = Math.max(0, Number(b.hp) - 2);
    lines.push(`伪梦神 HP -2 → ${b.hp}/${b.maxHp}`);
  } else if (!tie) {
    for (const r of rows) {
      const e = bossEntryOf(cb, r.refId);
      if (!e) continue;
      e.hp = Math.max(0, Number(e.hp) - 2);
      r.hpAfter = e.hp;
      await syncBossHp(e);
      if (!b.benched.includes(r.refId)) b.benched.push(r.refId);
    }
    b.benchedRound = b.round;
    lines.push('出战玩家 HP -2，下一轮不能出战');
  } else {
    lines.push('点数相同，僵持一轮');
  }

  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: `第 ${b.round} 轮 · 小队 ${playerSum} vs 伪梦神 ${sysTotal} · ${win ? '玩家胜' : tie ? '平局' : '玩家负'}`,
    sender: String(opts.sender || ''),
    channel: opts.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_result',
      combatId: cb.id || '',
      inviteSeq: Number(opts.seq) || 0,
      round: b.round,
      rows,
      playerSum,
      bossSum: sysTotal,
      bossRolls: sysRolls,
      bossDice: sysText,
      win,
      tie,
      lines,
      hp: b.hp,
      maxHp: b.maxHp,
      gm: true,
    },
  });

  /* 结算后先看还有没有人能战斗；都没有就判全员失败收场 */
  const ended = await endCombatIfNoPc(room, opts.channel || cb.channel);
  if (ended) {
    return { playerSum, bossSum: sysTotal, win, tie, hp: b.hp, ended: true };
  }

  /* 掉到 2 点：立刻进入二阶段 */
  if (Number(b.hp) <= 2 && Number(b.hp) > 0) await bossEnterPhase2(room, cb, b, opts.channel);

  return { playerSum, bossSum: sysTotal, win, tie, hp: b.hp };
}

/** 一阶段结算按钮：找最近一次推送（新的拼点邀请或老的 BOSS 邀请），缺席者代掷 */
async function bossStage1Resolve(body) {
  const room = await requireDmForCombat(body);
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 1) throw httpError(400, '伪梦神已经不在第一阶段');

  const all = await store.listMessages(0);
  const want = Number(body.seq) || 0;
  let inv = want ? all.find((m) => Number(m.seq) === want) : null;
  if (!inv) {
    const list = all.filter((m) => m.meta
      && (m.meta.type === 'boss_invite' || (m.meta.type === 'round_invite' && m.meta.boss))
      && String(m.meta.combatId || '') === String(cb.id || ''));
    inv = list.length ? list[list.length - 1] : null;
  }
  if (!inv) throw httpError(400, '还没推送本轮的拼点');

  const targets = Array.isArray(inv.meta.targets) ? inv.meta.targets : [];
  if (!targets.length) throw httpError(400, '这次出战的名单是空的');

  /* 同一张邀请只结算一次，免得主持人多点几下把 BOSS 血刷掉 */
  const done = all.some((m) => m.meta
    && m.meta.type === 'boss_result'
    && Number(m.meta.inviteSeq) === Number(inv.seq));
  if (done) throw httpError(400, '这一轮已经结算过了，推送下一轮再结算');

  const entries = all.filter((m) => m.meta
    && (m.meta.type === 'round_entry' || m.meta.type === 'boss_join')
    && Number(m.meta.inviteSeq) === Number(inv.seq));

  /* 系统骰：拼点邀请在推送时就掷好了，直接用卡片上那个数；老的 BOSS 邀请现掷 */
  const spec = inv.meta.sysDice ? sysDiceOf(inv.meta) : null;
  let sysRolls = Array.isArray(inv.meta.sysRolls) ? inv.meta.sysRolls.map(Number) : [];
  let sysTotal = inv.meta.sysTotal === undefined || inv.meta.sysTotal === null
    ? null
    : Number(inv.meta.sysTotal) || 0;
  let sysText = spec ? sysDiceText(spec) : String(inv.meta.attack || b.attack || '1d20+2d6');
  if (sysTotal === null) {
    const sys = spec ? rollSysDice(spec) : rollExpression(String(b.attack || '1d20+2d6'), 'normal');
    sysRolls = sys.rolls;
    sysTotal = sys.total;
  }

  return bossSettleTeam(room, cb, b, {
    seq: Number(inv.seq) || 0,
    targets,
    entries,
    sysTotal,
    sysRolls,
    sysText,
    channel: body.channel || cb.channel || 'main',
    sender: String(body.clientId || ''),
  });
}

/* ------------------------- 剧情杀 · 组队拼点 ------------------------- */

/** 剧情杀组队拼点结算：玩家 x 人合计 vs x 个狂热信徒合计 */
async function plotkillSettleTeam(room, cb, opts) {
  const targets = Array.isArray(opts.targets) ? opts.targets : [];
  const entries = Array.isArray(opts.entries) ? opts.entries : [];
  const fanatics = Array.isArray(opts.fanatics) ? opts.fanatics.map((f) => Object.assign({}, f)) : [];
  const sysTotal = Math.max(0, Number(opts.sysTotal) || 0);

  const best = bestEntryByRef(entries);
  const rows = targets.map((t) => {
    const got = best.get(String(t.refId));
    return {
      name: t.name,
      refId: String(t.refId || ''),
      roll: got ? got.roll : d6(),
      auto: !got,
    };
  });
  const playerSum = rows.reduce((a, r) => a + r.roll, 0);
  const win = playerSum > sysTotal;
  const tie = playerSum === sysTotal;
  const lines = [];

  if (win) {
    /* 赢：x 个狂热信徒每人扣 1 血，扣到 0 就直接从战斗里移除 */
    for (const f of fanatics) {
      const e = (cb.order || []).find((o) => o.id === f.id);
      if (!e) continue;
      e.hp = Math.max(0, Number(e.hp) - 1);
      f.hpAfter = e.hp;
    }
    const dead = fanatics.filter((f) => Number(f.hpAfter) <= 0);
    lines.push(`狂热信徒 HP -1${dead.length ? `，${dead.map((f) => f.name).join('、')} 被击倒` : ''}`);
    if (dead.length) {
      const ids = new Set(dead.map((f) => f.id));
      cb.order = (cb.order || []).filter((o) => !(o.kind === 'monster' && ids.has(o.id)));
    }
    const remain = (cb.order || []).filter((o) => o.kind === 'monster' && o.fanatic && Number(o.hp) > 0);
    if (!remain.length) {
      cb.plotkillWin = true;
      lines.push('狂热信徒全部被击倒，剧情杀胜利');
    }
  } else if (!tie) {
    /* 输：每个出战玩家 HP-1、SAN-1（与伤害数值无关，固定各 1 点） */
    for (const r of rows) {
      const e = (cb.order || []).find((o) => o.kind === 'pc' && String(o.refId) === String(r.refId));
      if (!e) continue;
      e.hp = Math.max(-99, (Number(e.hp) || 0) - 1);
      const before = e.san === undefined || e.san === null ? 3 : (Number(e.san) || 0);
      e.san = Math.max(0, before - 1);
      e.hypnotized = e.san <= 0;
      r.hpAfter = e.hp;
      r.sanAfter = e.san;
      if (e.refId) {
        const chars = await store.listCharacters();
        const c = chars.find((x) => x.id === e.refId);
        if (c) await store.patchCharacter(c.id, normalizeCharacter({ hp: e.hp, san: e.san }, c));
      }
    }
    lines.push('出战玩家 HP -1、SAN -1');
  } else {
    lines.push('点数相同，僵持一轮，双方都不扣');
  }

  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: `第 ${Number(opts.round) || 0} 轮 · 小队 ${playerSum} vs 狂热信徒 ${sysTotal} · ${win ? '玩家胜' : tie ? '平局' : '玩家负'}`,
    sender: String(opts.sender || ''),
    channel: opts.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'plotkill_result',
      combatId: cb.id || '',
      inviteSeq: Number(opts.seq) || 0,
      round: Number(opts.round) || 0,
      rows,
      playerSum,
      sysTotal,
      fanatics,
      win,
      tie,
      lines,
      winAll: Boolean(cb.plotkillWin),
      gm: true,
    },
  });

  /* 这一轮打完可能已经全员催眠 / 倒下：自动收场并提示全员失败 */
  const ended = await endCombatIfNoPc(room, opts.channel);
  return { playerSum, sysTotal, win, tie, plotkillWin: Boolean(cb.plotkillWin), combatEnded: ended };
}

/** 剧情杀「结算本轮」：找最近一次组队拼点，缺席者由主持人代掷 */
async function plotkillResolve(body) {
  const room = await requireDmForCombat(body);
  const cb = room.combat;
  if (!cb || !cb.active) throw httpError(400, '没有进行中的战斗');
  if (cb.gameMode !== 'plotkill') throw httpError(400, '当前不是剧情杀模式');

  const all = await store.listMessages(0);
  const want = Number(body.seq) || 0;
  let inv = want ? all.find((m) => Number(m.seq) === want) : null;
  if (!inv) {
    const list = all.filter((m) => m.meta && m.meta.type === 'round_invite' && m.meta.plotkillTeam
      && String(m.meta.combatId || '') === String(cb.id || ''));
    inv = list.length ? list[list.length - 1] : null;
  }
  if (!inv) throw httpError(400, '还没推送本轮的组队拼点');

  const targets = Array.isArray(inv.meta.targets) ? inv.meta.targets : [];
  if (!targets.length) throw httpError(400, '这次出战名单是空的');

  const done = all.some((m) => m.meta && m.meta.type === 'plotkill_result'
    && Number(m.meta.inviteSeq) === Number(inv.seq));
  if (done) throw httpError(400, '这一轮已经结算过了，推送下一轮再结算');

  const entries = all.filter((m) => m.meta && m.meta.type === 'round_entry'
    && Number(m.meta.inviteSeq) === Number(inv.seq));

  return plotkillSettleTeam(room, cb, {
    seq: Number(inv.seq) || 0,
    targets,
    entries,
    fanatics: Array.isArray(inv.meta.fanatics) ? inv.meta.fanatics : [],
    sysTotal: Number(inv.meta.sysTotal) || 0,
    round: Number(inv.meta.plotkillRound) || 0,
    channel: messageChannel(inv),
    sender: String(body.clientId || ''),
  });
}

/** 剧情杀：一键补齐狂热信徒（默认补到 20 个）到当前战斗 */
async function plotkillFanatics(body) {
  const room = await requireDmForCombat(body);
  const cb = room.combat;
  if (!cb || !cb.active) throw httpError(400, '没有进行中的战斗');
  if (cb.gameMode !== 'plotkill') throw httpError(400, '当前不是剧情杀模式');

  const total = clampInt(body.count, 1, 20, 20);
  const have = (cb.order || []).filter((o) => o.kind === 'monster' && o.fanatic).length;
  const need = Math.max(0, total - have);
  if (!need) return { added: 0, total: have };

  for (let i = 0; i < need; i++) {
    cb.order.push({
      id: uid('e-'),
      refId: null,
      name: `狂热信徒 ${have + i + 1}`,
      kind: 'monster',
      init: d6(),
      hp: 3,
      maxHp: 3,
      attack: '1d6',
      fanatic: true,
      civilian: false,
      ownerClientId: '',
    });
  }
  cb.order.sort((a, b) => {
    if (b.init !== a.init) return b.init - a.init;
    if (a.kind !== b.kind) return a.kind === 'pc' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  });
  await store.saveState(room);
  await systemMessage(`剧情杀 · 补齐 ${need} 名狂热信徒（共 ${total} 名，HP 3、攻击骰 1d6）`, body.channel || cb.channel);
  return { added: need, total };
}

/** 进入二阶段：召唤傀儡信徒，伪梦神开始吟诵（免疫攻击） */
async function bossEnterPhase2(room, cb, b, channel) {
  b.phase = 2;
  b.immune = true;
  b.round = 1;
  b.stunned = [];
  b.benched = [];
  b.benchedRound = 0;
  b.standby = [];
  b.p2stage = 'puppet';
  b.p2atkIdx = 0;
  b.p2actorIds = [];
  b.p2actorIdx = 0;
  b.p2acted = [];
  b.p2atkSeq = 0;
  b.playerSeq = 0;
  b.puppets = BOSS_PUPPET_NAMES.map((name) => ({ id: uid('pp-'), name, hp: 3, maxHp: 3 }));
  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: '伪梦神开始吟诵 · 召唤两名傀儡信徒（HP 3）· 第 1 回合，傀儡信徒准备精神攻击',
    sender: String(room.dm ? room.dm.clientId || '' : ''),
    channel: channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_phase2',
      combatId: cb.id || '',
      hp: b.hp,
      maxHp: b.maxHp,
      puppets: b.puppets,
      round: 1,
      gm: true,
    },
  });
}

/** 开始二阶段的新一回合：傀儡攻击阶段重新开始，本轮压制状态清空 */
async function bossBeginRound(room, cb, b, channel) {
  b.round = Number(b.round || 0) + 1;
  b.stunned = [];
  b.p2stage = 'puppet';
  b.p2atkIdx = 0;
  b.p2actorIds = [];
  b.p2actorIdx = 0;
  b.p2acted = [];
  b.p2atkSeq = 0;
  b.playerSeq = 0;
  await store.saveState(room);
  await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: `第 ${b.round} 回合开始 · 傀儡信徒准备精神攻击`,
    sender: String(room.dm ? room.dm.clientId || '' : ''),
    channel: channel || cb.channel || 'main',
    visibility: 'all',
    meta: { type: 'boss_round', combatId: cb.id || '', round: b.round, gm: true },
  });
}

/** 二阶段 ①：当前这只傀儡信徒对全体玩家发动精神攻击（DC 4，失败 HP-1 且本轮暂停行动） */
async function bossPuppetAttack(body) {
  const room = await requireDmForCombat(body);
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 2) throw httpError(400, '现在不是伪梦神的吟诵阶段');
  if ((b.p2stage || 'puppet') !== 'puppet') throw httpError(400, '现在不是傀儡攻击阶段，玩家正在行动');

  const alivePuppets = (b.puppets || []).filter((p) => p.hp > 0);
  const idx = Number(b.p2atkIdx) || 0;
  if (idx >= alivePuppets.length) throw httpError(400, '所有存活傀儡本轮都攻击过了，轮到玩家行动');
  const puppet = alivePuppets[idx];

  const pcs = (cb.order || []).filter((o) => o.kind === 'pc' && !o.hypnotized);
  if (!pcs.length) throw httpError(400, '没有可以行动的玩家');
  const targets = pcs.map((o) => ({
    refId: String(o.refId || ''),
    name: o.name,
    owner: String(o.ownerClientId || ''),
  }));

  const msg = await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: `第 ${b.round} 回合 · ${puppet.name} 精神攻击 · DC 4（失败 HP-1，本轮暂停行动）`,
    sender: String(body.clientId || ''),
    channel: body.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_spirit',
      combatId: cb.id || '',
      round: b.round,
      puppetId: puppet.id,
      puppetName: puppet.name,
      dc: 4,
      targets,
      gm: true,
    },
  });
  b.p2atkIdx = idx + 1;
  b.spiritSeq = Number(msg.seq) || 0;
  await store.saveState(room);
  return { seq: b.spiritSeq, targets, round: b.round, puppetName: puppet.name, attacked: b.p2atkIdx, total: alivePuppets.length };
}

/** 二阶段 ①：玩家掷骰抵抗 */
async function bossSpiritRoll(body) {
  const me = String(body.clientId || '');
  const seq = Number(body.seq) || 0;
  const room = await store.loadState();
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 2) throw httpError(400, '现在不是吟诵阶段');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'boss_spirit') throw httpError(404, '这次精神攻击不存在');

  const t = pickBossActor(room, all, inv, seq, body, 'boss_spirit_roll');
  if (!t) throw httpError(403, '你不在这次名单里，或者已经掷过了');

  const dc = Number(inv.meta.dc) || 4;
  const puppetName = String(inv.meta.puppetName || '傀儡信徒');
  const roll = d6();
  const ok = roll >= dc;
  const entry = bossEntryOf(cb, t.refId);
  if (!ok && entry) {
    entry.hp = Math.max(0, Number(entry.hp) - 1);
    await syncBossHp(entry);
    if (!b.stunned.includes(String(t.refId))) b.stunned.push(String(t.refId));
  }
  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: t.name,
    text: `${t.name} 对抗 ${puppetName} 精神攻击 ${roll} · ${ok ? '扛住' : '被压制，HP-1，本轮不能攻击'}`,
    sender: me,
    channel: inv.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_spirit_roll',
      combatId: cb.id || '',
      inviteSeq: seq,
      puppetName,
      characterId: t.refId,
      name: t.name,
      roll,
      ok,
      hpAfter: entry ? entry.hp : null,
    },
  });
  return { roll, ok };
}

/** 二阶段 ②：傀儡攻击完毕，进入玩家行动轮（按先攻顺序一个个来） */
async function bossPlayerPhase(body) {
  const room = await requireDmForCombat(body);
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 2) throw httpError(400, '现在不是吟诵阶段');
  if ((b.p2stage || 'puppet') !== 'puppet') throw httpError(400, '玩家行动轮已经开始');
  const alivePuppets = (b.puppets || []).filter((p) => p.hp > 0);
  if ((Number(b.p2atkIdx) || 0) < alivePuppets.length) {
    throw httpError(400, '还有傀儡没攻击完，先把傀儡的攻击推完');
  }

  const stunned = new Set((b.stunned || []).map(String));
  const actors = (cb.order || []).filter((o) => o.kind === 'pc' && !o.hypnotized && !stunned.has(String(o.refId)));

  if (!actors.length) {
    /* 全员被压制：直接跳到下一回合，傀儡重新攻击 */
    await appendMessage({
      kind: 'roll', author: '主持人', role: 'gm',
      text: `第 ${b.round} 回合 · 全员被精神压制，跳过玩家行动，直接进入下一回合`,
      sender: String(body.clientId || ''),
      channel: body.channel || cb.channel || 'main', visibility: 'all',
      meta: { type: 'boss_skip_player', combatId: cb.id || '', round: b.round, gm: true },
    });
    await bossBeginRound(room, cb, b, body.channel);
    return { skipped: true, round: b.round };
  }

  b.p2stage = 'player';
  b.p2actorIds = actors.map((o) => String(o.refId));
  b.p2actorIdx = 0;
  b.p2acted = [];

  const order = actors.map((o) => ({
    refId: String(o.refId || ''),
    name: o.name,
    owner: String(o.ownerClientId || ''),
  }));

  const msg = await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: `第 ${b.round} 回合 · 玩家行动轮 · 按先后顺序攻击傀儡信徒（DC 4）`,
    sender: String(body.clientId || ''),
    channel: body.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_player',
      combatId: cb.id || '',
      round: b.round,
      dc: 4,
      order,
      puppets: b.puppets,
      gm: true,
    },
  });
  b.playerSeq = Number(msg.seq) || 0;
  await store.saveState(room);
  return { seq: b.playerSeq, order, round: b.round, first: order[0] ? order[0].name : '' };
}

/** 二阶段 ②：轮到的那名玩家攻击傀儡（DC 4 命中，击破一个伪梦神 HP-1 → 进入下一回合） */
async function bossPlayerAttack(body) {
  const me = String(body.clientId || '');
  const room = await store.loadState();
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 2) throw httpError(400, '现在不是吟诵阶段');
  if ((b.p2stage || '') !== 'player') throw httpError(400, '现在不是玩家行动轮');

  const acted = new Set((b.p2acted || []).map(String));
  const order = (b.p2actorIds || []).map(String);
  const curRef = order.find((r) => !acted.has(r));
  if (!curRef) throw httpError(400, '本回合玩家都行动完了');

  const dmId = room.dm ? String(room.dm.clientId || '') : '';
  const chars = await store.listCharacters();
  const curChar = chars.find((c) => String(c.id) === curRef);
  const isOwner = curChar && String(curChar.ownerClientId || '') === me;
  const isDmReq = dmId && me === dmId;
  const curEntry = bossEntryOf(cb, curRef);
  if (!isOwner && !isDmReq) throw httpError(403, `现在轮到 ${curEntry ? curEntry.name : '别人'} 行动，还没轮到你`);

  const puppetId = String(body.puppetId || '');
  const puppet = (b.puppets || []).find((p) => String(p.id) === puppetId && p.hp > 0)
    || (b.puppets || []).find((p) => p.hp > 0);
  if (!puppet) throw httpError(400, '没有还活着的傀儡信徒');

  const dc = 4;
  const roll = d6();
  const ok = roll >= dc;
  let defeated = false;
  if (ok) {
    puppet.hp = Math.max(0, puppet.hp - 1);
    if (puppet.hp === 0) {
      defeated = true;
      b.hp = Math.max(0, Number(b.hp) - 1);
    }
  }
  b.p2acted.push(curRef);
  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: curEntry ? curEntry.name : '玩家',
    text: `${curEntry ? curEntry.name : '玩家'} 攻击 ${puppet.name} · ${roll} · ${ok ? (defeated ? '击破！伪梦神 HP -1' : '命中') : '落空'}`,
    sender: me,
    channel: body.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_player_roll',
      combatId: cb.id || '',
      inviteSeq: Number(b.playerSeq) || 0,
      round: b.round,
      characterId: curRef,
      name: curEntry ? curEntry.name : '玩家',
      puppetId: puppet.id,
      puppetName: puppet.name,
      puppetHp: puppet.hp,
      roll,
      ok,
      defeated,
      bossHp: Number(b.hp) || 0,
    },
  });

  const aliveAfter = (b.puppets || []).filter((p) => p.hp > 0).length;

  /* 击破傀儡：伪梦神 HP-1，然后进入下一回合（傀儡重新攻击）；血光见底或傀儡全灭则进三阶段 */
  if (defeated) {
    if (Number(b.hp) <= 0 || aliveAfter === 0) {
      await bossEnterPhase3(room, cb, b, body.channel);
      return { roll, ok, defeated, bossHp: b.hp, puppetHp: puppet.hp, phase3: true };
    }
    await bossBeginRound(room, cb, b, body.channel);
    return { roll, ok, defeated, bossHp: b.hp, puppetHp: puppet.hp, nextRound: b.round };
  }

  /* 没击破：看本轮还有没有人没行动，没有就进下一回合 */
  const actedNow = new Set((b.p2acted || []).map(String));
  const remain = order.filter((r) => !actedNow.has(r));
  if (!remain.length) {
    await bossBeginRound(room, cb, b, body.channel);
    return { roll, ok, defeated, bossHp: b.hp, puppetHp: puppet.hp, roundEnd: true, nextRound: b.round };
  }
  return { roll, ok, defeated, bossHp: b.hp, puppetHp: puppet.hp, nextActor: (bossEntryOf(cb, remain[0]) || {}).name || '' };
}

/** 三阶段：吟诵中断、虚弱，等最后一击 */
async function bossEnterPhase3(room, cb, b, channel) {
  b.phase = 3;
  b.immune = false;
  b.hp = 0;
  b.stunned = [];
  b.benched = [];
  b.benchedRound = 0;
  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: '吟诵中断 · 伪梦神陷入虚弱 · 只差最后一击',
    sender: String(room.dm ? room.dm.clientId || '' : ''),
    channel: channel || cb.channel || 'main',
    visibility: 'all',
    meta: { type: 'boss_phase3', combatId: cb.id || '', hp: 0, gm: true },
  });
}

/** 收尾：每人再掷一次骰（不算点数，只造气氛） */
async function bossFinalInvite(body) {
  const room = await requireDmForCombat(body);
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 3) throw httpError(400, '伪梦神还没进入虚弱状态');

  const pcs = (cb.order || []).filter((o) => o.kind === 'pc' && !o.hypnotized);
  const targets = pcs.map((o) => ({
    refId: String(o.refId || ''),
    name: o.name,
    owner: String(o.ownerClientId || ''),
  }));

  const msg = await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: '最后一击 · 每人掷一次骰子',
    sender: String(body.clientId || ''),
    channel: body.channel || cb.channel || 'main',
    visibility: 'all',
    meta: { type: 'boss_final', combatId: cb.id || '', targets, gm: true },
  });
  b.finalSeq = Number(msg.seq) || 0;
  await store.saveState(room);
  return { seq: b.finalSeq, targets };
}

async function bossFinalRoll(body) {
  const me = String(body.clientId || '');
  const seq = Number(body.seq) || 0;
  const room = await store.loadState();
  const { cb, b } = requireBossOn(room);
  if (b.phase !== 3) throw httpError(400, '还没到收尾');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'boss_final') throw httpError(404, '这次收尾邀请不存在');

  const t = pickBossActor(room, all, inv, seq, body, 'boss_final_roll');
  if (!t) throw httpError(403, '你已经掷过了');

  const roll = d6();
  await appendMessage({
    kind: 'roll',
    author: t.name,
    text: `${t.name} 掷出 ${roll}`,
    sender: me,
    channel: inv.channel || cb.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'boss_final_roll',
      combatId: cb.id || '',
      inviteSeq: seq,
      characterId: t.refId,
      name: t.name,
      roll,
    },
  });
  return { roll };
}

/** 退出 BOSS 战模式（战斗本身保留） */
async function bossEnd(body) {
  const room = await requireDmForCombat(body);
  const { cb } = requireBossOn(room);
  cb.boss = defaultBoss();
  cb.gameMode = 'none';
  await store.saveState(room);
  await systemMessage('伪梦神 BOSS 战结束', body.channel || cb.channel || 'main');
  return { ok: true };
}

/* ------------------------- 检定已移除 -------------------------
 * 掷骰只有自由掷骰（/api/damage），默认 1d6。检定 / DC 判定 / 赌徒逆转一并下线。
 */

/** 技能救：其他玩家对濒死者做一次无加成 DC=5 判定（掷 1d6>=5 成功，救回 1 HP） */
async function rescueCharacter(body) {
  const targetId = String(body.targetId || '');
  const me = String(body.clientId || '');
  const rescuerName = String(body.rescuerName || me || '某人').slice(0, 24);
  const channel = body.channel || 'main';
  const room = await store.loadState();

  const list = await store.listCharacters();
  const target = list.find((c) => c.id === targetId);
  if (!target) throw httpError(404, '目标角色卡不存在');
  const ds = target.deathSaves || {};
  if (ds.dead) throw httpError(403, '这个角色已经死亡，救不回来');
  if (Number(target.hp) > 0) throw httpError(403, '这个角色还没有濒死');
  if (ds.stable) throw httpError(403, '这个角色已经稳定了，不需要再救');

  const roll = d6();
  const success = roll >= 5;
  if (success) {
    await store.patchCharacter(target.id, normalizeCharacter({
      hp: 1,
      deathSaves: { s: 0, f: 0, dead: false, stable: false },
    }, target));
    /* 战斗顺序里的 HP 也同步 */
    if (Array.isArray(room.combat.order)) {
      const entry = room.combat.order.find((o) => o.refId === target.id);
      if (entry) { entry.hp = 1; await store.saveState(room); }
    }
  }

  const text = `${rescuerName} 对 ${target.name} 施救 · 1d6 (${roll}) vs DC 5 · ${success ? '成功，救回 1 点 HP' : '失败'}`;
  await appendMessage({
    kind: 'roll',
    author: rescuerName,
    text,
    sender: me,
    channel,
    visibility: 'all',
    audience: [],
    meta: {
      type: 'rescue',
      targetId: target.id,
      targetName: target.name,
      rescuerName,
      roll,
      dc: 5,
      success,
    },
  });

  return { roll, success, targetName: target.name };
}


/* ===================== 治疗骰（角色卡专属能力） =====================
 * 怪面医生（手术刀）、欧德莉（Audrey.F.Glanmor）：掷 1d6，目标回复同等 HP
 * 卡玛尔（卡尔玛）：掷 1d6，目标回复同等 SAN
 * 限制：卡主本人使用；真实世界（Asia/Shanghai）一天一次；任选一张已存在的角色卡为目标。
 */
const HEAL_HP_CHAR_IDS = new Set(['gd-mwowavuxe7eff773', 'gd-mwvytk6x91de5f58']); // 手术刀 / 欧德莉 · 加 HP
const HEAL_SAN_CHAR_ID = 'gd-mwyx8b6md5cb494c'; // 卡玛尔 · 加 SAN

/** 真实世界日期（中国时区），用于「一天一次」判定 */
function realWorldDateKey() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function healKindOf(charId) {
  const id = String(charId || '');
  if (HEAL_HP_CHAR_IDS.has(id)) return 'hp';
  if (id === HEAL_SAN_CHAR_ID) return 'san';
  return null;
}

async function healDiceRoll(body) {
  const me = String(body.clientId || '');
  const casterId = String(body.characterId || '');
  const targetId = String(body.targetId || '');
  const channel = String(body.channel || 'main');
  if (!me) throw httpError(400, '缺少玩家标识');
  if (!casterId) throw httpError(400, '缺少施术角色卡');
  if (!targetId) throw httpError(400, '请选择治疗目标');

  const kind = healKindOf(casterId);
  if (!kind) throw httpError(403, '这张卡没有治疗骰能力');

  const characters = await store.listCharacters();
  const caster = characters.find((c) => String(c.id) === casterId);
  if (!caster) throw httpError(404, '施术角色卡不存在');
  /* 卡主本人才能用 */
  if (String(caster.ownerClientId || '') !== me) throw httpError(403, '只有这张卡的卡主能使用治疗骰');

  const target = characters.find((c) => String(c.id) === targetId);
  if (!target) throw httpError(404, '治疗目标角色卡不存在');

  /* 真实世界一天一次 */
  const day = realWorldDateKey();
  const hd = (caster.healDaily && typeof caster.healDaily === 'object') ? caster.healDaily : {};
  if (hd[day]) throw httpError(403, '治疗骰今天已经用过了，明天再来');

  const roll = d6();
  const room = await store.loadState();
  let value;
  const before = kind === 'hp'
    ? (Number(target.hp) || 0)
    : (target.san == null ? 3 : (Number(target.san) || 0));
  if (kind === 'hp') {
    const maxHp = Math.max(1, Number(target.maxHp) || 8);
    value = Math.max(0, Math.min(maxHp, before + roll));
    await store.patchCharacter(target.id, normalizeCharacter({ hp: value }, target));
    if (Array.isArray(room.combat.order)) {
      const entry = room.combat.order.find((o) => o.kind === 'pc' && String(o.refId) === target.id);
      if (entry) { entry.hp = value; await store.saveState(room); }
    }
  } else {
    const before = target.san == null ? 3 : (Number(target.san) || 0);
    value = Math.max(0, Math.min(3, before + roll));
    await store.patchCharacter(target.id, normalizeCharacter({ san: value }, target));
    if (Array.isArray(room.combat.order)) {
      const entry = room.combat.order.find((o) => o.kind === 'pc' && String(o.refId) === target.id);
      if (entry) { entry.san = value; entry.hypnotized = value <= 0; if (!entry.hypnotized) entry.slept = false; await store.saveState(room); }
    }
  }

  /* 记录已用（写到施术卡） */
  const nextDaily = {};
  for (const k of Object.keys(hd)) if (/^\d{4}-\d{2}-\d{2}$/.test(k)) nextDaily[k] = Boolean(hd[k]);
  nextDaily[day] = true;
  await store.patchCharacter(caster.id, normalizeCharacter({ healDaily: nextDaily }, caster));

  const label = kind === 'hp' ? '治疗骰 · HP' : '治疗骰 · SAN';
  const unit = kind === 'hp' ? 'HP' : 'SAN';
  const text = `${caster.name} 对 ${target.name} 使用${label} · 1d6 (${roll}) · ${unit} +${value - before}（现 ${value}）`;
  const msg = await appendMessage({
    kind: 'roll',
    author: String(caster.name || '治疗骰'),
    text,
    sender: me,
    channel,
    visibility: 'all',
    audience: [],
    meta: {
      type: 'healdice',
      kind,
      casterId: String(caster.id),
      casterName: String(caster.name || ''),
      targetId: String(target.id),
      targetName: String(target.name || ''),
      roll,
      value,
      before,
      gain: value - before,
      day,
    },
  });
  return { ok: true, kind, roll, value, gain: value - before, targetName: target.name, day, seq: msg.seq };
}

/** 战斗操作只有主持人能做（开战、推进、结束） */
async function requireDmForCombat(body) {
  const room = await store.loadState();
  /* 频道级主持人：优先用请求里的频道（body.channel / 进行中战斗所在频道） */
  const chId = String((body && body.channel) || (room.combat && room.combat.channel) || '') || (room.channels[0] ? room.channels[0].id : 'main');
  const dm = channelDm(room, chId);
  const dmId = dm ? String(dm.clientId || '') : '';
  if (!dmId) throw httpError(403, '还没有主持人，先认领主持人');
  if (String(body.clientId || '') !== dmId) throw httpError(403, '只有该频道的主持人可以操作战斗');
  return room;
}

/** 攻击点数→伤害：6 大成功 2 点，5 扣 1 点，1-4 不造成伤害 */
function attackDamage(roll) {
  if (roll === 6) return 2;
  if (roll > 4) return 1;
  return 0;
}

/** 攻击：掷 1d6 判定点数，6 点 2 伤、5 点 1 伤、4 及以下无伤（无武器 / 无 AC） */
async function rollAttack(body) {
  const cid = String(body.characterId || '');
  const me = String(body.clientId || '');

  const list = await store.listCharacters();
  const c = list.find((x) => x.id === cid);
  if (!c) throw httpError(404, '角色卡不存在');

  const room = await store.loadState();
  const dmId = room.dm ? String(room.dm.clientId || '') : '';
  if (!canEditCharacter(c, me, dmId)) throw httpError(403, '无权用这张卡攻击');
  if (isHypnotized(room, cid)) throw httpError(403, '角色已被催眠，无法行动');

  /* 攻击是公开行动，同样要轮到你才能做 */
  if (!(dmId && me === dmId)) {
    const blocked = combatSpeechBlock(room, body.channel || 'main', cid);
    if (blocked) throw httpError(403, blocked);
  }

  const dmgRoll = d6();
  let dmg = attackDamage(dmgRoll);
  const targetId = String(body.targetId || '');
  let target = null;
  let hpAfter = null;
  let civilian = null;

  if (targetId) {
    const idx = (room.combat.order || []).findIndex((o) => o.id === targetId);
    if (idx >= 0) {
      target = room.combat.order[idx];
      if (target.civilian && room.combat.plotKill) {
        /* 平民（普通信徒）不能打：强行判定视为短暂失去理智，攻击无效且 SAN -1 */
        dmg = 0;
        const atk = (room.combat.order || []).find((o) => o.kind === 'pc' && String(o.refId) === String(cid));
        if (atk) {
          const before = atk.san === undefined || atk.san === null ? 3 : (Number(atk.san) || 0);
          atk.san = Math.max(0, before - 1);
          atk.hypnotized = atk.san <= 0;
          civilian = { san: atk.san, hypnotized: Boolean(atk.hypnotized) };
          if (atk.refId) {
            const chars = await store.listCharacters();
            const tc = chars.find((x) => x.id === atk.refId);
            if (tc) await store.patchCharacter(tc.id, normalizeCharacter({ hp: atk.hp, san: atk.san }, tc));
          }
        }
        await store.saveState(room);
      } else if (dmg > 0) {
        target.hp = Math.max(-99, (Number(target.hp) || 0) - dmg);
        sanHitTick(room, target);
        /* PC 掉血 / 掉 SAN 同步写回角色卡 */
        if (target.kind === 'pc' && target.refId) {
          const chars = await store.listCharacters();
          const tc = chars.find((x) => x.id === target.refId);
          if (tc) await store.patchCharacter(tc.id, normalizeCharacter({ hp: target.hp, san: target.san }, tc));
        }
        await store.saveState(room);
      }
      hpAfter = target.hp;
    }
  }

  const verdict = civilian ? '对平民下手' : (dmgRoll === 6 ? '大成功' : dmg > 0 ? '命中' : '未命中');
  const text = civilian
    ? `${c.name} 攻击掷 1d6 (${dmgRoll}) · 对平民挥出了武器，手在抖 · SAN -1（${civilian.san}/3）`
    : `${c.name} 攻击掷 1d6 (${dmgRoll}) · ${verdict} · 造成 ${dmg} 点伤害`
      + (target ? ` → ${target.name}（HP ${hpAfter}/${target.maxHp}）` : '');

  await appendMessage({
    kind: 'roll',
    author: c.name,
    text,
    sender: me,
    channel: body.channel || 'main',
    visibility: body.visibility || 'all',
    audience: Array.isArray(body.audience) ? body.audience : [],
    meta: {
      type: 'attack',
      characterId: c.id,
      avatar: c.avatar || '',
      roll: dmgRoll,
      dmg,
      verdict,
      targetName: target ? target.name : '',
      hpAfter,
      civilian: Boolean(civilian),
      sanAfter: civilian ? civilian.san : undefined,
      hypnotized: civilian ? civilian.hypnotized : undefined,
      gm: Boolean(dmId && me === dmId),
    },
  });

  return {
    roll: dmgRoll,
    dmg,
    verdict,
    targetName: target ? target.name : '',
    hpAfter,
    civilian: Boolean(civilian),
    sanAfter: civilian ? civilian.san : undefined,
  };
}

/**
 * 怪物攻击（系统结算）：攻击骰几个骰子就选几个目标，每个目标各吃 1 个骰面伤害；
 * 选的人数不够时，多出来的骰子随机落在已选目标身上（4d6 + 3 人 → 其中一人再吃一个 d6）。
 * 骰面点数直接扣 HP，PC 的 HP / SAN 同步写回角色卡。
 */
async function monsterAttack(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat || !combat.active || !Array.isArray(combat.order) || !combat.order.length) {
    throw httpError(400, '没有进行中的战斗');
  }

  const orderId = String(body.orderId || '');
  const entry = combat.order.find((o) => o.id === orderId);
  if (!entry || entry.kind !== 'monster') throw httpError(400, '当前行动的不是怪物');

  const rawAttack = String(entry.attack || '').trim();
  if (!rawAttack || rawAttack === '0') throw httpError(400, '这个怪物没有攻击骰');

  const parsed = parseDice(rawAttack);
  const n = Math.max(1, Math.min(20, Number(parsed.n) || 1));
  const sides = Math.max(2, Math.min(1000, Number(parsed.sides) || 6));

  const ids = [...new Set((Array.isArray(body.targetIds) ? body.targetIds : []).map(String))]
    .filter((id) => id && id !== entry.id)
    .slice(0, n);
  const targets = ids.map((id) => combat.order.find((o) => o.id === id)).filter(Boolean);
  if (!targets.length) throw httpError(400, '先选攻击目标');

  /* 逐个骰子分配：先每人一个，剩下的随机分给已选目标 */
  const rolls = [];
  const assigned = targets.map(() => []);
  for (let i = 0; i < n; i += 1) {
    const v = dN(sides);
    rolls.push(v);
    const idx = i < targets.length ? i : crypto.randomInt(0, targets.length);
    assigned[idx].push(v);
  }

  const hits = targets.map((t, i) => {
    const dice = assigned[i];
    const dmg = dice.reduce((a, b) => a + b, 0);
    t.hp = Math.max(-99, (Number(t.hp) || 0) - dmg);
    sanHitTick(room, t);
    return { id: t.id, name: t.name, dice, dmg, hp: t.hp, maxHp: t.maxHp, kind: t.kind };
  });

  /* PC 掉血 / 掉 SAN 同步回角色卡（没开剧情杀时不动角色卡的 SAN） */
  for (const t of targets) {
    if (t.kind !== 'pc' || !t.refId) continue;
    const chars = await store.listCharacters();
    const tc = chars.find((x) => x.id === t.refId);
    if (!tc) continue;
    const patch = { hp: t.hp };
    if (t.san !== undefined && t.san !== null) patch.san = t.san;
    await store.patchCharacter(tc.id, normalizeCharacter(patch, tc));
  }
  await store.saveState(room);

  const total = rolls.reduce((a, b) => a + b, 0);
  const text = `${entry.name} 攻击 ${parsed.text}（${rolls.join('、')}）`
    + hits.map((h) => ` → ${h.name} 受 ${h.dmg} 伤（HP ${h.hp}/${h.maxHp}）`).join('');

  await appendMessage({
    kind: 'roll',
    author: entry.name,
    text,
    sender: String(body.clientId || ''),
    channel: body.channel || 'main',
    visibility: 'all',
    audience: [],
    meta: {
      type: 'monster_attack',
      attacker: entry.name,
      attackerId: entry.id,
      expr: parsed.text,
      rolls: [rolls],
      total,
      hits,
      gm: true,
    },
  });

  return { rolls, hits, total };
}

/**
 * 怪物攻击（拼点制）：攻击骰只用来拼点，不再直接当伤害。
 * 主持人点当前行动的怪物 → 选 1 名玩家 → 系统把怪物的攻击骰掷好亮在卡片上，
 * 由玩家自己掷 1d6 对抗：玩家点数 ≥ 怪物点数算挡下，严格小于则 HP-1 且 SAN-1。
 */
async function monsterContest(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat || !combat.active || !Array.isArray(combat.order) || !combat.order.length) {
    throw httpError(400, '没有进行中的战斗');
  }

  const orderId = String(body.orderId || '');
  const attacker = combat.order.find((o) => o.id === orderId);
  if (!attacker || attacker.kind !== 'monster') throw httpError(400, '当前行动的不是怪物');

  const rawAttack = String(attacker.attack || '').trim();
  if (!rawAttack || rawAttack === '0') throw httpError(400, '这个怪物没有攻击骰');

  const targetId = String(body.targetId || '');
  const target = combat.order.find((o) => o.id === targetId);
  if (!target || target.kind !== 'pc' || !target.refId) throw httpError(400, '先选一个玩家当目标');
  if (target.hypnotized) throw httpError(400, '这个角色已经被催眠，换一个目标');

  const sys = rollExpression(rawAttack, 'normal');
  const chars = await store.listCharacters();
  const targetChar = chars.find((x) => x.id === target.refId);

  /* 点名：被打的玩家拿到发言权，直到主持人点下一位 */
  combat.talkers = [target.id];
  combat.acting = [target.id];
  await store.saveState(room);

  const msg = await appendMessage({
    kind: 'roll',
    author: attacker.name,
    text: `${attacker.name} 攻击 ${target.name}（拼点 ${sys.parsed.text} = ${sys.total}）· 等 ${target.name} 掷 1d6 抵挡`,
    sender: String(body.clientId || ''),
    channel: body.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'monster_contest',
      combatId: combat.id || '',
      round: combat.round,
      attackerId: attacker.id,
      attackerName: attacker.name,
      targetId: target.id,
      targetRefId: target.refId,
      targetName: target.name,
      owner: targetChar ? String(targetChar.ownerClientId || '') : '',
      expr: sys.parsed.text,
      rolls: sys.rolls,
      total: sys.total,
      gm: true,
    },
  });

  return { seq: msg.seq, total: sys.total, targetName: target.name, attackerName: attacker.name };
}

/** 玩家自己掷 1d6 抵挡（主持人可代掷，传 characterId） */
async function monsterContestJoin(body) {
  const seq = Number(body.seq);
  const me = String(body.clientId || '');
  if (!seq || !me) throw httpError(400, '参数不全');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'monster_contest') throw httpError(404, '这次攻击已经过期');
  const meta = inv.meta;

  const room = await store.loadState();
  const combat = room.combat;
  if (!combat || !combat.active) throw httpError(400, '战斗已经结束');

  const dmId = dmIdOf(room, combat.channel || 'main') || '';
  const isDmActing = Boolean(dmId && me === dmId);
  const wantCid = String(body.characterId || '');
  if (isDmActing) {
    if (wantCid && wantCid !== String(meta.targetRefId || '')) throw httpError(403, '代掷的角色不对');
  } else if (me !== String(meta.owner || '')) {
    throw httpError(403, '这次攻击不是打你的');
  }

  const settled = all.some((m) => m.meta
    && m.meta.type === 'monster_contest_result'
    && Number(m.meta.seq) === seq);
  if (settled) throw httpError(400, '这次攻击已经掷过了');

  const entry = (combat.order || []).find((o) => o.id === String(meta.targetId || '')
    || (o.kind === 'pc' && String(o.refId) === String(meta.targetRefId || '')));
  if (!entry) throw httpError(400, '目标已经不在战斗里了');

  const roll = d6();
  const sysTotal = Number(meta.total) || 0;
  const blocked = roll >= sysTotal;

  if (!blocked) {
    entry.hp = Math.max(-99, (Number(entry.hp) || 0) - 1);
    const before = entry.san === undefined || entry.san === null ? 3 : (Number(entry.san) || 0);
    entry.san = Math.max(0, before - 1);
    entry.hypnotized = entry.san <= 0;
    if (entry.kind === 'pc' && entry.refId) {
      const chars = await store.listCharacters();
      const c = chars.find((x) => x.id === entry.refId);
      if (c) await store.patchCharacter(c.id, normalizeCharacter({ hp: entry.hp, san: entry.san }, c));
    }
  }
  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: entry.name,
    text: blocked
      ? `${entry.name} 拼点 ${roll} vs ${meta.attackerName} ${sysTotal} · 挡下`
      : `${entry.name} 拼点 ${roll} vs ${meta.attackerName} ${sysTotal} · 被击中，HP-1、SAN-1`,
    sender: me,
    channel: messageChannel(inv),
    visibility: 'all',
    meta: {
      type: 'monster_contest_result',
      combatId: combat.id || '',
      seq,
      characterId: entry.refId,
      name: entry.name,
      attackerName: meta.attackerName || '怪物',
      roll,
      sysTotal,
      blocked,
      hp: entry.hp,
      maxHp: entry.maxHp,
      san: entry.san,
      hypnotized: Boolean(entry.hypnotized),
    },
  });

  /* 这一下可能把最后一名玩家打趴：自动收场并提示全员失败 */
  const ended = await endCombatIfNoPc(room, messageChannel(inv));

  return {
    name: entry.name,
    roll,
    sysTotal,
    blocked,
    hp: entry.hp,
    san: entry.san,
    hypnotized: Boolean(entry.hypnotized),
    combatEnded: ended,
  };
}

/** 死亡豁免：HP 归零后每回合掷 1d6，3 成功稳定、3 失败死亡、自然 6 回 1 血 */async function deathSaveRoll(body) {
  const id = String(body.id || '');
  const me = String(body.clientId || '');
  const list = await store.listCharacters();
  const c = list.find((x) => x.id === id);
  if (!c) throw httpError(404, '角色卡不存在');

  const room = await store.loadState();
  const dmId = room.dm ? String(room.dm.clientId || '') : '';
  if (!canEditCharacter(c, me, dmId)) throw httpError(403, '无权操作这张卡');

  if (Number(c.hp) > 0) throw httpError(400, 'HP 还没归零，不需要死亡豁免');
  const ds = Object.assign({ s: 0, f: 0, dead: false, stable: false }, c.deathSaves || {});
  if (ds.dead) throw httpError(400, '这张卡已经死亡');
  if (ds.stable) throw httpError(400, '已经稳定了，不需要再掷');

  /* 1d6：6 回 1 血醒来 / 4-5 成功 / 2-3 失败 / 1 记 2 失败；3 成功稳定、3 失败死亡 */
  const roll = d6();
  let s = ds.s;
  let f = ds.f;
  let note = '';
  let revived = false;

  if (roll === 6) {
    revived = true;
    s = 0;
    f = 0;
    note = '自然 6 · 恢复 1 点 HP，醒来';
    await store.patchCharacter(c.id, { hp: 1, deathSaves: { s: 0, f: 0, dead: false, stable: false } });
  } else if (roll === 1) {
    f += 2;
    note = '自然 1 · 记 2 次失败';
  } else if (roll >= 4) {
    s += 1;
    note = '成功';
  } else {
    f += 1;
    note = '失败';
  }

  let dead = false;
  let stable = false;
  if (!revived) {
    if (f >= 3) { f = 3; dead = true; note += ' · 死亡'; }
    else if (s >= 3) { s = 3; stable = true; note += ' · 稳定'; }
    await store.patchCharacter(c.id, { deathSaves: { s, f, dead, stable } });
  }

  await appendMessage({
    kind: 'roll',
    author: c.name,
    text: `${c.name} 死亡豁免 1d6 (${roll}) · ${note} · 成功 ${s}/3 失败 ${f}/3`,
    sender: me,
    channel: body.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'death',
      characterId: c.id,
      avatar: c.avatar || '',
      roll,
      note,
      s,
      f,
      dead,
      stable,
      revived,
      gm: Boolean(dmId && me === dmId),
    },
  });

  return { roll, s, f, dead, stable, revived };
}

/** 长休 / 短休：主持人一键安排全队 */
async function partyRest(body) {
  const room = await store.loadState();
  const dmId = dmIdOf(room, String(body.channel || '') || 'main') || '';
  if (!dmId) throw httpError(403, '这个频道还没有主持人，先认领主持人');
  if (String(body.clientId || '') !== dmId) throw httpError(403, '只有该频道的主持人可以安排休息');

  const type = body.type === 'short' ? 'short' : 'long';
  const list = await store.listCharacters();
  const pcs = list.filter((c) => !c.isNpc);

  /* 长休：治疗骰次数恢复（清空施术卡的 healDaily），对全部角色卡生效 */
  const healResetNames = [];
  if (type === 'long') {
    for (const hc of list) {
      if (healKindOf(hc.id) && hc.healDaily && Object.keys(hc.healDaily).length) {
        await store.patchCharacter(hc.id, normalizeCharacter({ healDaily: {} }, hc));
        healResetNames.push(hc.name);
      }
    }
  }

  const rows = [];
  for (const c of pcs) {
    const before = Number(c.hp) || 0;
    const maxHp = Math.max(1, Number(c.maxHp) || 1);
    let after = before;
    let detail = null;
    let updSan = null;

    if (type === 'long') {
      after = maxHp;
      /* 长休同时回满 SAN（上限 3） */
      updSan = 3;
    } else {
      /* 短休救不了濒死的人（HP 已经为 0 的跳过，留待长休或治疗） */
      if (before <= 0) {
        rows.push({ name: c.name, from: before, to: before, healed: 0, detail: null, skipped: true });
        continue;
      }
      /* 短休：纯 1d6，至少回 1 点 */
      const die = d6();
      const gain = Math.max(1, die);
      after = Math.min(maxHp, before + gain);
      detail = { die, gain };
    }

    const healed = after - before;
    const upd = {};
    if (healed !== 0) upd.hp = after;
    if (updSan !== null && (Number(c.san) || 0) !== updSan) upd.san = updSan;

    /* 恢复意识后死亡豁免计数清零 */
    const ds = c.deathSaves || {};
    if (after > 0 && (ds.s || ds.f || ds.stable)) {
      upd.deathSaves = { s: 0, f: 0, dead: false, stable: false };
    }
    if (Object.keys(upd).length) await store.patchCharacter(c.id, upd);
    rows.push({ name: c.name, from: before, to: after, healed, detail });
  }

  const woke = rows.filter((r) => r.from <= 0 && r.to > 0).map((r) => r.name);
  const text = type === 'long'
    ? `长休 · 全队 HP、SAN 已回满${woke.length ? ` · ${woke.join('、')} 恢复了意识` : ''}${healResetNames.length ? ' · 治疗骰次数已恢复' : ''}`
    : `短休 · ${rows.filter((r) => r.healed > 0).map((r) => `${r.name} +${r.healed}`).join('，') || '没有人需要恢复'}`;

  await appendMessage({
    kind: 'system',
    author: '主持人',
    text,
    sender: String(body.clientId || ''),
    channel: body.channel || 'main',
    visibility: 'all',
  });

  return { type, rows };
}

async function combatStart(body) {
  await requireDmForCombat(body);
  const room = await store.loadState();
  const characters = await store.listCharacters();
  const order = [];

  /* 只让勾选的参战者入场；不传则退回「全部角色卡」的老行为 */
  const pick = Array.isArray(body.participants) && body.participants.length
    ? new Set(body.participants.map(String))
    : null;

  for (const c of characters) {
    if (pick && !pick.has(c.id)) continue;
    order.push({
      id: uid('e-'),
      refId: c.id,
      name: c.name,
      kind: 'pc',
      init: d6(),
      hp: c.hp,
      maxHp: c.maxHp,
      san: c.san === undefined || c.san === null ? 3 : clampInt(c.san, 0, 99, 3),
      ownerClientId: c.ownerClientId || '',
    });
  }

  const monsters = Array.isArray(body.monsters) ? body.monsters : [];
  for (const m of monsters) {
    const name = String((m && m.name) || '').trim();
    if (!name) continue;
    const maxHp = clampInt(m.hp, 1, 9999, 2);
    /* 攻击骰：普通信徒 0（不攻击）、狂热信徒 1d6、伪梦神 4d6，允许主持人手填 */
    const attack = String((m && m.attack) || '').trim().slice(0, 20);
    order.push({
      id: uid('e-'),
      refId: null,
      name: name.slice(0, 40),
      kind: 'monster',
      init: m.init === undefined || m.init === null || m.init === '' ? d6() : clampInt(m.init, -99, 99, 0),
      hp: maxHp,
      maxHp,
      attack,
      /* 普通信徒 = 平民：剧情杀里不允许攻击，强行判定会掉 SAN */
      civilian: Boolean(m && m.civilian),
      /* 狂热信徒：剧情杀组队拼点时参与对方合计 */
      fanatic: Boolean(m && m.fanatic),
      ownerClientId: '',
    });
  }

  /* 游戏模式已下线（剧情杀 / 伪梦神 BOSS 战都玩过了）：开战一律普通模式 */
  const gm = 'none';

  /* 剧情杀：没预加怪物时默认铺满 20 个狂热信徒（HP 3、攻击骰 1d6） */
  if (gm === 'plotkill' && !order.some((o) => o.kind === 'monster')) {
    for (let i = 0; i < 20; i++) {
      order.push({
        id: uid('e-'),
        refId: null,
        name: `狂热信徒 ${i + 1}`,
        kind: 'monster',
        init: d6(),
        hp: 3,
        maxHp: 3,
        attack: '1d6',
        fanatic: true,
        civilian: false,
        ownerClientId: '',
      });
    }
  }

  order.sort((a, b) => {
    if (b.init !== a.init) return b.init - a.init;
    if (a.kind !== b.kind) return a.kind === 'pc' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  });

  const t0 = firstPcTurn(order);

  room.combat = {
    id: uid('c-'),
    active: true,
    round: 1,
    turn: t0,
    order,
    channel: String(body.channel || 'main'),
    /* 开战先给先攻第一位的 PC 开口，其余人等主持人点名（怪物不占先攻） */
    talkers: order[t0] && order[t0].kind === 'pc' ? [order[t0].id] : [],
    acting: order[t0] && order[t0].kind === 'pc' ? [order[t0].id] : [],
    /* 没显式传就继承此前设置，避免「先开剧情杀再开战」时开关丢失。
       游戏模式已下线：plotKill 一律强制 false */
    plotKill: false,
    gameMode: gm,
    /* 开战前设的禁言开关带进来，默认都不禁，只有勾选 true 才禁 */
    lockOoc: room.combat.lockOoc === true,
    lockIc: room.combat.lockIc === true,
    boss: cloneBoss(),
  };
  /* 剧情杀模式 = SAN 机制生效；两者保持一致 */
  if (room.combat.gameMode === 'plotkill') room.combat.plotKill = true;
  initSan(room);
  /* 伪梦神 BOSS 战：开战即拉起 BOSS 状态 */
  if (room.combat.gameMode === 'dream') {
    room.combat.boss = cloneBoss();
    room.combat.boss.on = true;
  }
  await store.saveState(room);

  const seqText = room.combat.order.map((o) => `${o.name}(${o.init})`).join(' → ');
  await systemMessage(`战斗开始 · 先攻：${seqText || '无参战者'} · 轮到 ${room.combat.order[t0] ? room.combat.order[t0].name : '—'}`, body.channel);

  return room.combat;
}

/** 下一个该行动的玩家下标：怪物不占先攻，直接跳过；绕回开头表示进入下一轮 */
function nextPcTurn(order, from) {
  const n = Array.isArray(order) ? order.length : 0;
  if (!n) return { index: -1, wrapped: true };
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    const wrapped = from + step >= n;
    if (order[i] && order[i].kind === 'pc') return { index: i, wrapped };
  }
  return { index: -1, wrapped: true };
}

/** 第一个该行动的玩家下标（没有 PC 就退回 0） */
function firstPcTurn(order) {
  const i = (order || []).findIndex((o) => o && o.kind === 'pc');
  return i < 0 ? 0 : i;
}

async function combatNext(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat.active || !combat.order.length) throw httpError(400, '当前没有进行中的战斗');

  const nxt = nextPcTurn(combat.order, combat.turn);
  let turn = nxt.index < 0 ? 0 : nxt.index;
  let round = combat.round;
  let sanChanged = [];
  /* 绕回开头 = 进入下一轮；怪物不占先攻，所以只在玩家之间轮转 */
  if (nxt.wrapped) {
    round += 1;
    sanChanged = sanRoundTick(room);
    await syncSanToCharacters(room);
  }
  combat.turn = turn;
  combat.round = round;
  /* 换人行动 = 上一批的发言窗口关闭 */
  const cur = combat.order[turn];
  combat.talkers = cur && cur.kind === 'pc' ? [cur.id] : [];
  combat.acting = cur && cur.kind === 'pc' ? [cur.id] : [];
  await store.saveState(room);

  await systemMessage(`第 ${round} 轮 · 轮到 ${cur ? cur.name : '—'}`, body.channel);
  if (sanChanged.length) await systemMessage(sanTickText(round, sanChanged), body.channel);
  /* 没有能行动的玩家了就直接收场 */
  if (await endCombatIfNoPc(room, body.channel)) return room.combat;
  return combat;
}

/** 主持人勾选玩家 → 设为当前行动组（可多人），发言权全交给他们 */
async function combatSetTurn(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat.active || !combat.order.length) throw httpError(400, '当前没有进行中的战斗');
  const raw = Array.isArray(body.orderIds)
    ? body.orderIds.map(String)
    : (body.orderId ? [String(body.orderId)] : []);
  const ids = [];
  let firstTurn = -1;
  for (const id of raw) {
    const idx = (combat.order || []).findIndex((o) => o.id === id && o.kind === 'pc');
    if (idx < 0) continue;
    const o = combat.order[idx];
    if (o.hypnotized || Number(o.hp) <= 0) continue;
    ids.push(o.id);
    if (firstTurn < 0) firstTurn = idx;
  }
  if (firstTurn >= 0) combat.turn = firstTurn;
  combat.talkers = ids;
  combat.acting = ids;
  await store.saveState(room);
  const names = ids.map((id) => (combat.order.find((o) => o.id === id) || {}).name).filter(Boolean);
  return { turn: combat.turn, talkers: combat.talkers, acting: combat.acting, names };
}

/**
 * 玩家点「我 RP 完了（结束本回合）」：只通知主持人，不改动战斗推进。
 * 记录绑在当前这次推送（seq）上，主持人换一批人后自动重置。
 */
async function combatRpDone(body) {
  const room = await store.loadState();
  const combat = room.combat;
  if (!combat || !combat.active) throw httpError(400, '当前没有进行中的战斗');

  const me = String(body.clientId || '');
  if (!me) throw httpError(400, '缺少身份');

  const orderId = String(body.orderId || '');
  const entry = (combat.order || []).find((o) => o.id === orderId && o.kind === 'pc');
  if (!entry) throw httpError(400, '这名角色不在本场战斗里');

  const characters = await store.listCharacters();
  const char = characters.find((c) => String(c.id) === String(entry.refId));
  const owner = char ? String(char.ownerClientId || '') : '';
  const isDmMe = Boolean(room.dm && room.dm.clientId && room.dm.clientId === me);
  if (owner !== me && !isDmMe) throw httpError(403, '只能结束自己角色的回合');

  /* 只有被点名（本次推送 / 当前行动）的人才有资格结束自己的回合 */
  const talkers = Array.isArray(combat.talkers) ? combat.talkers.map(String) : [];
  const acting = Array.isArray(combat.acting) ? combat.acting.map(String) : [];
  if (talkers.length && !talkers.includes(orderId) && !acting.includes(orderId)) {
    throw httpError(400, '现在不是你行动的回合');
  }

  const seq = Number(body.seq) || 0;
  const cur = (combat.rpDone && typeof combat.rpDone === 'object') ? combat.rpDone : { seq: 0, ids: [] };
  const curSeq = Number(cur.seq) || 0;
  const ids = Array.isArray(cur.ids) ? cur.ids.map(String) : [];
  /* 传了 seq 且和当前推送对不上：说明主持人已经换了下一批人，这次点击作废 */
  if (seq && curSeq && seq !== curSeq) {
    return { ok: true, skipped: true, ids };
  }
  const first = !ids.includes(orderId);
  if (first) {
    ids.push(orderId);
    combat.rpDone = { seq: seq || curSeq, ids };
    await store.saveState(room);
    await appendMessage({
      kind: 'system',
      author: '系统',
      role: 'system',
      text: `【RP 结束】${entry.name} 说「我 RP 完了」，这一回合可以推进了`,
      sender: '',
      channel: combat.channel || body.channel || 'main',
      /* 只给主持人看：玩家之间不用互相刷屏 */
      visibility: 'dm',
      audience: [],
      meta: {
        type: 'rp_done',
        combatId: combat.id || '',
        inviteSeq: seq,
        orderId,
        characterId: String(entry.refId || ''),
        name: entry.name,
        round: Number(combat.round) || 0,
      },
    });
  }
  return { ok: true, ids: combat.rpDone.ids };
}

/** 本轮拼点：全体参战 PC 各掷一次对抗系统方，一次性出结果 */
async function combatContest(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat.active || !combat.order.length) throw httpError(400, '没有进行中的战斗');

  const label = String(body.label || '').trim().slice(0, 24) || '拼点';

  /* 主持人一起把系统骰定好：本轮拼点用几颗几面骰、加多少修正 */
  const sysDice = sysDiceSpec(body);

  /* 主持人勾了本轮行动者就只对这些人生效，不传则全体 PC */
  const turnIds = Array.isArray(body.orderIds) && body.orderIds.length
    ? new Set(body.orderIds.map(String))
    : null;
  const pcs = combat.order.filter((o) => o.kind === 'pc' && !o.hypnotized && (!turnIds || turnIds.has(o.id)));
  if (!pcs.length) throw httpError(400, '本轮还没有可行动的角色（被催眠的不能行动）');

  const rows = pcs.map((o) => {
    const mine = d6();
    const sys = rollSysDice(sysDice);
    return {
      name: o.name,
      refId: o.refId || '',
      roll: mine,
      total: mine,
      sysRolls: sys.rolls,
      sysRoll: sys.sum,
      sysMod: sysDice.mod,
      sysTotal: sys.total,
      win: mine > sys.total,
      tie: mine === sys.total,
    };
  });

  const wins = rows.filter((r) => r.win).length;
  const loses = rows.filter((r) => !r.win && !r.tie).length;
  const ties = rows.filter((r) => r.tie).length;

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    role: 'gm',
    text: `${label}对抗 · 玩家 ${wins} 胜 ${loses} 负${ties ? ` ${ties} 平` : ''}`,
    sender: String(body.clientId || ''),
    channel: body.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'contest',
      label,
      sysMod: sysDice.mod,
      sysDice,
      rows,
      gm: true,
    },
  });

  return { rows };
}

/** 拼点邀请：主持人发一张邀请卡，玩家自己点参与、自己掷 */
async function contestInvite(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat.active || !combat.order.length) throw httpError(400, '没有进行中的战斗');

  const label = String(body.label || '').trim().slice(0, 24) || '拼点';

  /* 主持人决定系统方掷什么骰：面数 / 个数 / 修正，随邀请一起定死 */
  const sysDice = sysDiceSpec(body);

  const turnIds = Array.isArray(body.orderIds) && body.orderIds.length
    ? new Set(body.orderIds.map(String))
    : null;
  const pcs = combat.order.filter((o) => o.kind === 'pc' && (!turnIds || turnIds.has(o.id)));
  if (!pcs.length) throw httpError(400, '没有可邀请的角色');

  const characters = await store.listCharacters();
  const targets = pcs.map((o) => {
    const c = characters.find((x) => x.id === o.refId);
    return {
      orderId: o.id,
      refId: o.refId || '',
      name: o.name,
      owner: c ? String(c.ownerClientId || '') : '',
    };
  });

  combat.talkers = targets.map((t) => t.orderId).filter(Boolean);
  combat.acting = [];
  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    text: `${label}拼点 · 等待 ${targets.length} 人参加`,
    sender: String(body.clientId || ''),
    channel: body.channel || 'main',
    visibility: 'all',
    meta: {
      type: 'contest_invite',
      label,
      sysMod: sysDice.mod,
      sysDice,
      targets,
      gm: true,
    },
  });

  return { targets };
}

/** 玩家点「参加拼点」：自己掷一次，独立出一条结果 */
async function contestJoin(body) {
  const seq = Number(body.seq);
  const me = String(body.clientId || '');
  if (!seq || !me) throw httpError(400, '参数不全');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'contest_invite') throw httpError(404, '这个拼点邀请不存在');
  const meta = inv.meta;

  const room = await store.loadState();
  const dmId = dmIdOf(room, messageChannel(inv)) || '';

  const entries = all.filter((m) => m.meta
    && m.meta.type === 'contest_entry'
    && Number(m.meta.inviteSeq) === seq);
  const doneRefs = new Set(entries.map((m) => String(m.meta.characterId || '')));

  /* 按角色卡判重：一个人有两张卡就可以各掷一次，主持人可以代掷 */
  const isDmActing = Boolean(dmId && me === dmId);

  const targets = Array.isArray(meta.targets) ? meta.targets : [];
  let target = targets.find((t) => t.owner === me && !doneRefs.has(t.refId));
  /* 主持人可以代替还没掷的人投 */
  if (!target && dmId && me === dmId) target = targets.find((t) => !doneRefs.has(t.refId));
  if (!target) throw httpError(403, '你不在这次邀请名单里，或者已经掷过了');
  if (isHypnotized(room, target.refId)) throw httpError(403, '角色已被催眠，无法行动');

  /* 玩家 1d6 vs 系统骰（系统骰由主持人在发起邀请时定好） */
  const mine = d6();
  const sysSpec = sysDiceOf(meta);
  const sys = rollSysDice(sysSpec);
  const sysTotal = sys.total;
  const win = mine > sysTotal;
  const tie = mine === sysTotal;
  const verdict = win ? '胜' : tie ? '平' : '负';

  await appendMessage({
    kind: 'roll',
    author: target.name,
    text: `${target.name} 拼点 ${mine} vs ${sysTotal} · ${verdict}`,
    sender: me,
    channel: messageChannel(inv),
    visibility: 'all',
    meta: {
      type: 'contest_entry',
      inviteSeq: seq,
      characterId: target.refId || '',
      name: target.name,
      roll: mine,
      total: mine,
      sysRolls: sys.rolls,
      sysRoll: sys.sum,
      sysMod: sysSpec.mod,
      sysDice: sysSpec,
      sysTotal,
      win,
      tie,
      label: meta.label || '拼点',
    },
  });

  return {
    name: target.name, roll: mine, total: mine,
    sysRolls: sys.rolls, sysRoll: sys.sum, sysMod: sysSpec.mod, sysTotal, win, tie,
  };
}

/* 石头剪刀布 */
const RPS_HANDS = ['rock', 'paper', 'scissors'];
const RPS_CN = { rock: '石头', paper: '布', scissors: '剪刀' };
const RPS_BEATS = { rock: 'scissors', scissors: 'paper', paper: 'rock' };

/** 主持人发起猜拳 */
async function rpsInvite(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat.active || !combat.order.length) throw httpError(400, '没有进行中的战斗');

  const turnIds = Array.isArray(body.orderIds) && body.orderIds.length
    ? new Set(body.orderIds.map(String))
    : null;
  const pcs = combat.order.filter((o) => o.kind === 'pc' && (!turnIds || turnIds.has(o.id)));
  if (!pcs.length) throw httpError(400, '没有可邀请的角色');

  const characters = await store.listCharacters();
  const targets = pcs.map((o) => {
    const c = characters.find((x) => x.id === o.refId);
    return {
      orderId: o.id,
      refId: o.refId || '',
      name: o.name,
      owner: c ? String(c.ownerClientId || '') : '',
    };
  });

  combat.talkers = targets.map((t) => t.orderId).filter(Boolean);
  combat.acting = [];
  await store.saveState(room);

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    text: `猜拳 · 等 ${targets.length} 人出拳`,
    sender: String(body.clientId || ''),
    channel: body.channel || 'main',
    visibility: 'all',
    meta: { type: 'rps_invite', targets, gm: true },
  });

  return { targets };
}

/** 玩家出拳：系统随机出，一次定胜负 */
async function rpsJoin(body) {
  const seq = Number(body.seq);
  const me = String(body.clientId || '');
  const hand = RPS_HANDS.includes(body.hand) ? body.hand : 'rock';
  if (!seq || !me) throw httpError(400, '参数不全');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'rps_invite') throw httpError(404, '这次猜拳邀请不存在');

  const room = await store.loadState();
  const dmId = dmIdOf(room, messageChannel(inv)) || '';
  const isDmActing = Boolean(dmId && me === dmId);

  const entries = all.filter((m) => m.meta
    && m.meta.type === 'rps_result'
    && Number(m.meta.inviteSeq) === seq);
  const doneRefs = new Set(entries.map((m) => String(m.meta.characterId || '')));

  /* 按角色卡判重：每张卡各出一次拳 */

  const targets = Array.isArray(inv.meta.targets) ? inv.meta.targets : [];
  let target = targets.find((t) => t.owner === me && !doneRefs.has(t.refId));
  if (!target && isDmActing) target = targets.find((t) => !doneRefs.has(t.refId));
  if (!target) throw httpError(403, '你不在这次邀请名单里，或者已经出过拳了');
  if (isHypnotized(room, target.refId)) throw httpError(403, '角色已被催眠，无法行动');

  const sysHand = RPS_HANDS[crypto.randomInt(0, 3)];
  const win = RPS_BEATS[hand] === sysHand;
  const tie = hand === sysHand;

  await appendMessage({
    kind: 'roll',
    author: target.name,
    text: `${target.name} 出${RPS_CN[hand]} vs 系统出${RPS_CN[sysHand]} · ${win ? '胜' : tie ? '平' : '负'}`,
    sender: me,
    channel: messageChannel(inv),
    visibility: 'all',
    meta: {
      type: 'rps_result',
      inviteSeq: seq,
      characterId: target.refId || '',
      name: target.name,
      hand,
      sysHand,
      win,
      tie,
    },
  });

  return { hand, sysHand, win, tie };
}

/* ------------------- 本轮行动：掷骰 / 拼点 / 猜拳 ------------------- */

const ROUND_MODES = ['dice', 'contest', 'rps'];
const ROUND_MODE_CN = { dice: '掷骰', contest: '拼点', rps: '猜拳' };

/** 主持人推送本轮行动：三选一定玩法 + 定参与者，玩家在聊天卡片上自己参与 */
async function combatRoundInvite(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat.active || !combat.order.length) throw httpError(400, '没有进行中的战斗');

  const mode = ROUND_MODES.includes(String(body.mode)) ? String(body.mode) : 'dice';
  const label = String(body.label || '').trim().slice(0, 24) || ROUND_MODE_CN[mode];

  /* 勾了谁就推给谁；一个都没勾 = 全体参战 PC */
  const turnIds = Array.isArray(body.orderIds) && body.orderIds.length
    ? new Set(body.orderIds.map(String))
    : null;

  /* 伪梦神一阶段：直接复用「拼点 + 全队合计」，只是结算按 BOSS 规则走。
     出战最多 5 人，被催眠和本轮禁赛的人自动跳过。 */
  const bb = combat.boss;
  const bossBound = Boolean(combat.gameMode === 'dream' && bb && bb.on
    && Number(bb.phase) === 1 && mode === 'contest' && body.team);

  /* 剧情杀组队拼点：玩家 x 人合计 vs x 个狂热信徒合计。
     x = 主持人勾的人数（不勾默认 4），狂热信徒按先攻顺序取前 x 个存活的。 */
  const plotkillTeam = Boolean(combat.gameMode === 'plotkill' && mode === 'contest' && body.team && !bossBound);

  const hasPick = Boolean(turnIds && turnIds.size);
  let pcs;
  if (hasPick) {
    pcs = combat.order.filter((o) => o.kind === 'pc' && !o.hypnotized && turnIds.has(o.id));
  } else if (bossBound || plotkillTeam) {
    pcs = combat.order.filter((o) => o.kind === 'pc' && !o.hypnotized);
  } else {
    /* 一个都没勾：只推给当前行动的那名玩家；全部勾选才算推给全体 */
    const cur = combat.order[combat.turn];
    pcs = (cur && cur.kind === 'pc' && !cur.hypnotized) ? [cur] : [];
  }
  if (bossBound) {
    /* 每推送一次算一轮；上上轮判下的禁赛在这里自动解除 */
    if (bb.inviteSeq) bb.round = Number(bb.round || 1) + 1;
    if (bb.benchedRound && bb.round > bb.benchedRound + 1) {
      bb.benched = [];
      bb.benchedRound = 0;
    }
    const benched = new Set((bb.benched || []).map(String));
    pcs = pcs.filter((o) => !o.hypnotized && Number(o.hp) > 0 && !benched.has(String(o.refId)));
    pcs = pcs.slice(0, 5);
  }
  if (!pcs.length) {
    throw httpError(400, bossBound
      ? '没有可出战的角色（被催眠，或本轮禁赛）'
      : (hasPick ? '没有可行动的角色（被催眠的不能行动）' : '当前玩家无法行动，先点「下一位」换人再推送'));
  }

  /* 剧情杀：最多 20 人；不勾就默认 4 人；不能超过存活狂热信徒数 */
  let fanaticPool = [];
  if (plotkillTeam) {
    fanaticPool = combat.order.filter((o) => o.kind === 'monster' && o.fanatic && Number(o.hp) > 0);
    if (!fanaticPool.length) throw httpError(400, '没有存活的狂热信徒了');
    if (!turnIds && pcs.length > 5) pcs = pcs.slice(0, 5);
    pcs = pcs.slice(0, Math.max(1, Math.min(20, fanaticPool.length)));
  }

  const characters = await store.listCharacters();
  const targets = pcs.map((o) => {
    const c = characters.find((x) => x.id === o.refId);
    return {
      orderId: o.id,
      refId: o.refId || '',
      name: o.name,
      owner: c ? String(c.ownerClientId || '') : '',
    };
  });

  const meta = {
    type: 'round_invite',
    /* 归属哪一场战斗：前端据此只统计本场的进度，换一场就自动清零 */
    combatId: combat.id || '',
    mode,
    /* 战斗里推的骰都算战斗骰：DC 判定吃「战斗专精 / 均衡主义」的减免 */
    usage: 'combat',
    label,
    round: bossBound ? Number(bb.round || 1) : combat.round,
    targets,
    gm: true,
  };
  if (bossBound) {
    meta.boss = true;
    meta.bossRound = Number(bb.round || 1);
  }
  if (plotkillTeam) {
    /* 每推送一次算一轮 */
    combat.plotkillRound = Number(combat.plotkillRound || 0) + 1;
    meta.plotkillTeam = true;
    meta.plotkillRound = combat.plotkillRound;
    meta.round = combat.plotkillRound;
    meta.team = true;
    /* 按先攻顺序取前 x 个存活的狂热信徒，各掷 1d6，合计就是对方点数 */
    const picked = fanaticPool.slice(0, pcs.length);
    const fanatics = picked.map((f) => ({
      id: f.id,
      name: f.name,
      roll: d6(),
      hp: Number(f.hp) || 0,
      maxHp: Number(f.maxHp) || 3,
    }));
    meta.fanatics = fanatics;
    meta.sysRolls = fanatics.map((f) => f.roll);
    meta.sysTotal = fanatics.reduce((a, f) => a + f.roll, 0);
  }
  if (mode === 'contest' && !plotkillTeam) {
    meta.sysDice = sysDiceSpec(body);
    /* 全队合计模式：BOSS 的骰在推送时先掷好，卡片上直接亮出来 */
    if (body.team) {
      meta.team = true;
      const boss = rollSysDice(meta.sysDice);
      meta.sysRolls = boss.rolls;
      meta.sysRoll = boss.sum;
      meta.sysTotal = boss.total;
    }
  }
  if (mode === 'dice') meta.dc = clampInt(body.dc, 0, 6, 0);

  const rule = plotkillTeam
    ? `全队合计 vs ${(meta.fanatics || []).length} 名狂热信徒 = ${Number(meta.sysTotal) || 0}`
    : mode === 'contest'
      ? (meta.team
        ? `全队合计 vs 系统 ${sysDiceText(meta.sysDice)} = ${meta.sysTotal}`
        : `系统 ${sysDiceText(meta.sysDice)}`)
      : mode === 'rps'
        ? '系统随机出拳'
        : (meta.dc ? `DC ${meta.dc}` : '不判 DC');

  /* 点名 = 打开这批人的发言窗口，上一次点名的那批自动闭嘴。
     推送后橙色「当前行动」释放；只有赌徒留在当前行动里，等他决定保留/再骰后才退出 */
  combat.talkers = targets.map((t) => t.orderId).filter(Boolean);
  combat.acting = targets
    .filter((t) => { const c = characters.find((x) => x.id === t.refId); return c && c.buff === 'gambler'; })
    .map((t) => t.orderId)
    .filter(Boolean);
  await store.saveState(room);

  const msg = await appendMessage({
    kind: 'roll',
    author: '主持人',
    text: `第 ${meta.round} 轮 · ${label}（${rule}）· 等 ${targets.length} 人参与`,
    sender: String(body.clientId || ''),
    channel: body.channel || 'main',
    visibility: 'all',
    meta,
  });

  /* 新一次推送 = 新的 RP 窗口：上一批人的「我 RP 完了」自动作废 */
  combat.rpDone = { seq: Number(msg.seq) || 0, ids: [] };
  await store.saveState(room);

  /* BOSS 战：记下这次推送，后面「结算本轮」和禁赛逻辑都靠它 */
  if (bossBound) {
    bb.standby = targets.map((t) => String(t.refId || '')).filter(Boolean);
    bb.inviteSeq = Number(msg.seq) || 0;
    await store.saveState(room);
  }

  return { mode, targets, meta };
}

/** 玩家点卡片参与：按邀请里定好的玩法结算 */
/** 全队合计：确认所有人（含赌徒已定夺）都掷完后，一次性结算 */
async function settleTeamIfReady(room, inv, seq, sender) {
  const meta = inv.meta || {};
  if (!meta.team) return null;
  const after = await store.listMessages(0);
  const doneList = after.filter((m) => m.meta
    && m.meta.type === 'round_entry'
    && Number(m.meta.inviteSeq) === seq);
  const targetsAll = Array.isArray(meta.targets) ? meta.targets : [];
  if (!targetsAll.length) return null;
  const already = after.some((m) => m.meta
    && (m.meta.type === 'round_team' || m.meta.type === 'boss_result' || m.meta.type === 'plotkill_result')
    && Number(m.meta.inviteSeq) === seq);
  if (already) return null;

  const latest = bestEntryByRef(doneList); /* 每人取最后一次（赌徒再骰以第二次为准） */
  const allFinal = targetsAll.every((t) => {
    const e = latest.get(String(t.refId));
    return e && e.meta && e.meta.final !== false;
  });
  if (!allFinal) return null;

  const members = targetsAll.map((t) => {
    const e = latest.get(String(t.refId));
    return { name: t.name, roll: e ? e.roll : 0, characterId: String(t.refId || '') };
  });
  const total = members.reduce((a, b) => a + b.roll, 0);
  const sysTotal = Number(meta.sysTotal) || 0;
  const channel = messageChannel(inv);

  if (meta.plotkillTeam) {
    await plotkillSettleTeam(room, room.combat, {
      seq, targets: targetsAll, entries: doneList,
      fanatics: Array.isArray(meta.fanatics) ? meta.fanatics : [],
      sysTotal, round: Number(meta.plotkillRound) || 0, channel, sender,
    });
    return { total, settled: 'plotkill' };
  }

  if (meta.boss && room.combat.boss && room.combat.boss.on) {
    if (Number(room.combat.boss.phase) === 1) {
      await bossSettleTeam(room, room.combat, room.combat.boss, {
        seq, targets: targetsAll, entries: doneList, sysTotal,
        sysRolls: Array.isArray(meta.sysRolls) ? meta.sysRolls : [],
        sysText: meta.sysDice ? sysDiceText(sysDiceOf(meta)) : String(room.combat.boss.attack || '1d20+2d6'),
        channel, sender,
      });
    }
    return { total, settled: 'boss' };
  }

  await appendMessage({
    kind: 'roll', author: '主持人',
    text: `全队合计 ${total} vs 系统 ${sysTotal} · ${total > sysTotal ? '胜' : total === sysTotal ? '平' : '负'}`,
    sender, channel, visibility: 'all',
    meta: {
      type: 'round_team', inviteSeq: seq, label: meta.label || '拼点', round: Number(meta.round) || 0,
      members, total,
      sysRolls: meta.sysRolls || [], sysRoll: meta.sysRoll, sysMod: (meta.sysDice && Number(meta.sysDice.mod)) || 0,
      sysTotal, win: total > sysTotal, tie: total === sysTotal,
    },
  });
  return { total, settled: 'team' };
}

/** 赌徒定夺后，把他从「当前行动（橙色）」里移除（发言权仍保留，直到下一次点名） */
async function clearGamblerActing(room, refId) {
  const cb = room && room.combat;
  if (!cb) return;
  cb.acting = (cb.acting || []).filter((id) => {
    const o = (cb.order || []).find((x) => x.id === id);
    return !o || String(o.refId) !== String(refId);
  });
  await store.saveState(room);
}

/** 赌徒：第一次掷完后自己决定「保留本次」或「再骰一次（只算第二次）」 */
async function combatRoundGamble(body) {
  const me = String(body.clientId || '');
  const seq = Number(body.seq);
  const action = String(body.action || '');
  if (!seq || !me) throw httpError(400, '参数不全');

  const room = await store.loadState();
  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'round_invite') throw httpError(404, '这次本轮邀请不存在');
  const dmId = dmIdOf(room, messageChannel(inv)) || '';
  const isDmActing = Boolean(dmId && me === dmId);
  const meta = inv.meta;
  const mode = ROUND_MODES.includes(String(meta.mode)) ? String(meta.mode) : 'dice';

  const entries = all.filter((m) => m.meta && m.meta.type === 'round_entry' && Number(m.meta.inviteSeq) === seq);
  const chars = await store.listCharacters();

  let entry = null;
  const wantCid = String(body.characterId || '');
  if (isDmActing && wantCid) entry = entries.find((m) => String(m.meta.characterId) === wantCid && m.meta.gamble);
  if (!entry) {
    entry = entries.find((m) => {
      if (!m.meta.gamble) return false;
      const c = chars.find((x) => String(x.id) === String(m.meta.characterId));
      return c && String(c.ownerClientId || '') === me;
    });
  }
  if (!entry) throw httpError(403, '这不是你的赌徒掷骰，或者还没掷过');
  if (entry.meta.final !== false) throw httpError(400, '这次已经定夺过了');

  if (action === 'keep') {
    await store.patchMessage(entry.seq, { meta: Object.assign({}, entry.meta, { final: true }) });
    await clearGamblerActing(room, entry.meta.characterId);
    await settleTeamIfReady(room, inv, seq, me);
    return { kept: true, roll: Number(entry.meta.roll) || 0 };
  }
  if (action !== 'reroll') throw httpError(400, '未知操作');
  if (entry.meta.rerolled) throw httpError(400, '已经再骰过了');
  if (mode === 'rps') throw httpError(400, '猜拳不能重骰');

  let upd = { final: true, gamble: 'reroll', rerolled: true };
  let text = '';
  if (mode === 'contest') {
    const mine = d6();
    upd.roll = mine;
    upd.total = mine;
    if (meta.team) {
      text = `${entry.meta.name} 再骰 ${mine}（只算这一次）`;
    } else {
      const sysSpec = sysDiceOf(meta);
      const sys = rollSysDice(sysSpec);
      const win = mine > sys.total;
      const tie = mine === sys.total;
      Object.assign(upd, {
        sysRolls: sys.rolls, sysRoll: sys.sum, sysMod: sysSpec.mod, sysDice: sysSpec,
        sysTotal: sys.total, win, tie,
      });
      text = `${entry.meta.name} 再骰 ${mine} vs ${sys.total} · ${win ? '胜' : tie ? '平' : '负'}（只算这一次）`;
    }
  } else {
    const roll = d6();
    const dcBase = clampInt(meta.dc, 0, 6, 0);
    const tc = chars.find((c) => String(c.id) === String(entry.meta.characterId));
    const dcMod = dcBase ? buffDcMod(tc, 'combat') : 0;
    const dc = dcBase ? Math.max(1, dcBase + dcMod) : 0;
    const win = dc ? roll >= dc : null;
    Object.assign(upd, { roll, dc, dcBase, dcMod, dcBuff: dcMod && tc ? getBuff(tc).name : '', win });
    text = `${entry.meta.name} 再骰 ${roll}${dc ? ` vs DC ${dc} · ${win ? '成功' : '失败'}` : ''}（只算这一次）`;
  }

  await store.patchMessage(entry.seq, { meta: Object.assign({}, entry.meta, upd), text });
  await clearGamblerActing(room, entry.meta.characterId);
  await settleTeamIfReady(room, inv, seq, me);
  return { rerolled: true, roll: upd.roll, win: upd.win };
}

async function combatRoundJoin(body) {
  const seq = Number(body.seq);
  const me = String(body.clientId || '');
  if (!seq || !me) throw httpError(400, '参数不全');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'round_invite') throw httpError(404, '这次本轮邀请不存在');
  const meta = inv.meta;
  const mode = ROUND_MODES.includes(String(meta.mode)) ? String(meta.mode) : 'dice';

  const room = await store.loadState();
  const dmId = dmIdOf(room, messageChannel(inv)) || '';
  const isDmActing = Boolean(dmId && me === dmId);

  const entries = all.filter((m) => m.meta
    && m.meta.type === 'round_entry'
    && Number(m.meta.inviteSeq) === seq);

  const chars = await store.listCharacters();
  const charOf = (refId) => chars.find((c) => String(c.id) === String(refId));
  const hasEntry = (refId) => entries.some((m) => String(m.meta.characterId) === String(refId));

  /* 按角色卡判重：每人本轮只掷一次（赌徒的第二次通过单独接口「再骰一次」覆盖） */
  const targets = Array.isArray(meta.targets) ? meta.targets : [];
  const wantCid = isDmActing ? String(body.characterId || '') : '';
  let target = wantCid
    ? targets.find((t) => String(t.refId) === wantCid && !hasEntry(t.refId))
    : null;
  if (!target) target = targets.find((t) => t.owner === me && !hasEntry(t.refId));
  if (!target && isDmActing) target = targets.find((t) => !hasEntry(t.refId));
  if (!target) throw httpError(403, '你不在这次名单里，或者已经参与过了');
  if (isHypnotized(room, target.refId)) throw httpError(403, '角色已被催眠，无法行动');

  const isGambler = Boolean(charOf(target.refId) && charOf(target.refId).buff === 'gambler');

  const entry = {
    type: 'round_entry',
    combatId: room.combat.id || meta.combatId || '',
    mode,
    inviteSeq: seq,
    characterId: target.refId || '',
    name: target.name,
    label: meta.label || ROUND_MODE_CN[mode],
    round: Number(meta.round) || 0,
    /* 赌徒第一次掷完先「待定」：自己决定再骰一次（覆盖）还是保留本次 */
    final: !isGambler,
    gamble: isGambler ? 'first' : '',
    rerolled: false,
  };

  let text = '';
  if (mode === 'rps') {
    const hand = RPS_HANDS.includes(body.hand) ? body.hand : 'rock';
    const sysHand = RPS_HANDS[crypto.randomInt(0, 3)];
    const win = RPS_BEATS[hand] === sysHand;
    const tie = hand === sysHand;
    Object.assign(entry, { hand, sysHand, win, tie });
    text = `${target.name} 出${RPS_CN[hand]} vs 系统出${RPS_CN[sysHand]} · ${win ? '胜' : tie ? '平' : '负'}`;
  } else if (mode === 'contest') {
    const mine = d6();
    if (meta.team) {
      /* 全队合计：每人只出自己的 1d6，最后所有人的骰子加起来和 BOSS 比 */
      Object.assign(entry, { roll: mine, total: mine, team: true });
      text = `${target.name} 拼点掷出 ${mine} · 全队累计中`;
    } else {
      const sysSpec = sysDiceOf(meta);
      const sys = rollSysDice(sysSpec);
      const win = mine > sys.total;
      const tie = mine === sys.total;
      Object.assign(entry, {
        roll: mine, total: mine,
        sysRolls: sys.rolls, sysRoll: sys.sum, sysMod: sysSpec.mod, sysDice: sysSpec,
        sysTotal: sys.total, win, tie,
      });
      text = `${target.name} 拼点 ${mine} vs ${sys.total} · ${win ? '胜' : tie ? '平' : '负'}`;
    }
  } else {
    const roll = d6();
    const dcBase = clampInt(meta.dc, 0, 6, 0);
    /* 战斗骰：按这个人自己的序章 BUFF 减 DC */
    const chars = await store.listCharacters();
    const tc = chars.find((c) => c.id === target.refId);
    const dcMod = dcBase ? buffDcMod(tc, 'combat') : 0;
    const dcBuff = dcMod && tc ? getBuff(tc).name : '';
    const dc = dcBase ? Math.max(1, dcBase + dcMod) : 0;
    const win = dc ? roll >= dc : null;
    Object.assign(entry, { roll, dc, dcBase, dcMod, dcBuff, win });
    text = dc
      ? `${target.name} 掷骰 ${roll} vs DC ${dc}${dcMod ? `（DC ${dcBase}，${dcBuff} ${dcMod}）` : ''} · ${win ? '成功' : '失败'}`
      : `${target.name} 掷骰 ${roll}`;
  }

  await appendMessage({
    kind: 'roll',
    author: target.name,
    text,
    sender: me,
    channel: messageChannel(inv),
    visibility: 'all',
    meta: entry,
  });

  /* 全队合计：最后一个人（且赌徒已决定保留/再骰）后一次性结算 */
  if (entry.team) {
    await settleTeamIfReady(room, inv, seq, String(body.clientId || ''));
  }

  return entry;
}

/* ------------------------- 随机抽选报名 ------------------------- */

/** 主持人发起随机抽选报名；draw=最终抽取人数，0=仅报名（主持人截止后只公布名单） */
async function lotteryOpen(body) {
  const room = await requireDmForCombat(body);
  const title = String(body.title || '随机抽选').slice(0, 40) || '随机抽选';
  const draw = clampInt(body.draw, 0, 99, 0);
  const closeNum = clampInt(body.closeNum, 0, 99, 0);

  const characters = await store.listCharacters();
  const combat = room.combat;
  const turnIds = Array.isArray(body.orderIds) && body.orderIds.length
    ? new Set(body.orderIds.map(String))
    : null;

  /* 报名池：默认全部玩家角色卡；战斗中主持人可勾选本轮行动者来限定 */
  let pool;
  if (!body.independent && combat && combat.active && combat.order.length) {
    pool = combat.order
      .filter((o) => o.kind === 'pc' && (!turnIds || turnIds.has(o.id)))
      .map((o) => {
        const c = characters.find((x) => x.id === o.refId);
        return {
          refId: o.refId || '',
          name: o.name,
          owner: c ? String(c.ownerClientId || '') : '',
        };
      });
  } else {
    pool = characters
      .filter((c) => !c.isNpc)
      .map((c) => ({
        refId: String(c.id),
        name: String(c.name || ''),
        owner: String(c.ownerClientId || ''),
      }));
  }
  pool = pool.filter((t) => t.refId);
  if (!pool.length) throw httpError(400, '没有可报名的角色卡');

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    text: `${title} · 开始报名（${closeNum > 0 ? `满 ${closeNum} 人自动截止` : '主持人手动截止'}${draw > 0 ? `，随机抽 ${draw} 人` : '，仅报名'}）`,
    sender: String(body.clientId || ''),
    channel: body.channel || 'main',
    visibility: 'all',
    meta: { type: 'lottery_open', title, draw, closeNum, pool, gm: true },
  });

  return { title, draw, closeNum, pool };
}

/** 玩家用自己的角色卡报名；不限人数，主持人截止后按 draw 抽取 */
async function lotteryJoin(body) {
  const seq = Number(body.seq);
  const me = String(body.clientId || '');
  const cardId = String(body.cardId || body.characterId || '');
  if (!seq || !me || !cardId) throw httpError(400, '参数不全');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'lottery_open') throw httpError(404, '这次报名不存在');
  const meta = inv.meta;

  if (all.some((m) => m.meta && m.meta.type === 'lottery_result' && Number(m.meta.inviteSeq) === seq)) {
    throw httpError(403, '已经开奖了');
  }

  const room = await store.loadState();
  const dmId = dmIdOf(room, messageChannel(inv)) || '';
  const isDmActing = Boolean(dmId && me === dmId);

  const pool = Array.isArray(meta.pool) ? meta.pool : [];
  const target = pool.find((t) => String(t.refId) === cardId);
  if (!target) throw httpError(403, '这张卡不在报名名单里');
  if (!isDmActing && target.owner !== me) throw httpError(403, '这不是你的角色卡');

  const entries = all.filter((m) => m.meta
    && m.meta.type === 'lottery_entry'
    && Number(m.meta.inviteSeq) === seq);
  const doneRefs = new Set(entries.map((m) => String(m.meta.characterId || '')));
  if (doneRefs.has(cardId)) throw httpError(403, '已经报名过了');
  if (isHypnotized(room, cardId)) throw httpError(403, '角色已被催眠，无法行动');

  await appendMessage({
    kind: 'roll',
    author: target.name,
    text: `${target.name} 报名了「${meta.title || '随机抽选'}」`,
    sender: me,
    channel: messageChannel(inv),
    visibility: 'all',
    meta: {
      type: 'lottery_entry',
      inviteSeq: seq,
      characterId: cardId,
      name: target.name,
      title: meta.title || '',
    },
  });

  const pulled = all.filter((m) => m.meta && m.meta.type === 'lottery_pull'
    && Number(m.meta.inviteSeq) === seq);
  const pulledIds = new Set();
  for (const p of pulled) {
    for (const x of (Array.isArray(p.meta.members) ? p.meta.members : [])) {
      pulledIds.add(String(x.characterId || ''));
    }
  }
  const count = new Set([...doneRefs, ...pulledIds, cardId]).size;
  const closeNum = Number(meta.closeNum) || 0;
  /* 报名达到截止人数就自动截止，并按 draw 抽取（draw=0 仅公布名单） */
  let result = null;
  if (closeNum > 0 && count >= closeNum) {
    result = await lotteryDraw(seq, messageChannel(inv), Number(meta.draw) || 0);
  }
  return { name: target.name, count, draw: Number(meta.draw) || 0, closeNum, result };
}

/** 主持人手动截止报名；draw>0 时随机抽几个人，0 只公布名单 */
async function lotteryClose(body) {
  const seq = Number(body.seq);
  if (!seq) throw httpError(400, '参数不全');

  const all = await store.listMessages(0);
  const inv = all.find((m) => Number(m.seq) === seq);
  if (!inv || !inv.meta || inv.meta.type !== 'lottery_open') throw httpError(404, '这次报名不存在');
  await requireDmForCombat({ ...body, channel: messageChannel(inv) });
  if (all.some((m) => m.meta && m.meta.type === 'lottery_result' && Number(m.meta.inviteSeq) === seq)) {
    throw httpError(403, '已经开奖了');
  }
  return lotteryDraw(seq, messageChannel(inv), Number(inv.meta.draw) || 0);
}

/** 主持人直接拉人：点名把角色加入活动，无需玩家自己报名 */
async function lotteryPull(body) {
  const room = await requireDmForCombat(body);
  const channel = String(body.channel || 'main');
  const title = String(body.title || '主持人点名').slice(0, 40) || '主持人点名';
  const ids = [...new Set((Array.isArray(body.cardIds) ? body.cardIds : []).map(String).filter(Boolean))];
  if (!ids.length) throw httpError(400, '请先勾选要拉入的角色');
  if (ids.length > 60) throw httpError(400, '一次最多拉 60 个角色');
  const characters = await store.listCharacters();
  const byId = new Map(characters.map((c) => [String(c.id), c]));
  const members = [];
  for (const id of ids) {
    const c = byId.get(id);
    if (!c) continue;
    members.push({ characterId: String(c.id), name: String(c.name || '') });
  }
  if (!members.length) throw httpError(400, '选中的角色卡不存在');

  const all = await store.listMessages(0);
  const open = all.filter((m) => m.meta && m.meta.type === 'lottery_open'
    && messageChannel(m) === channel
    && !all.some((r) => r.meta && r.meta.type === 'lottery_result' && Number(r.meta.inviteSeq) === Number(m.seq)))
    .slice(-1)[0];
  const inviteSeq = open ? Number(open.seq) : 0;

  const msg = await appendMessage({
    kind: 'roll',
    author: '主持人',
    text: `${title} · 主持人直接拉入 ${members.map((x) => x.name).join('、')}`,
    sender: String(body.clientId || ''),
    channel,
    visibility: 'all',
    meta: { type: 'lottery_pull', title, inviteSeq, members, gm: true },
  });

  /* 若有正在进行的报名卡，达到自动截止人数时同步截止 */
  let result = null;
  if (open && Number(open.meta.closeNum) > 0) {
    const pulledIds = new Set(members.map((x) => x.characterId));
    const entered = all.filter((m) => m.meta && m.meta.type === 'lottery_entry'
      && Number(m.meta.inviteSeq) === inviteSeq)
      .map((m) => String(m.meta.characterId || ''));
    const total = new Set([...entered, ...pulledIds]).size;
    if (total >= Number(open.meta.closeNum)) {
      result = await lotteryDraw(inviteSeq, channel, Number(open.meta.draw) || 0);
    }
  }
  return { message: msg, members, inviteSeq, result };
}

/** 核心：从报名者里不放回随机抽 draw 人；draw=0 只公布名单不抽取 */
async function lotteryDraw(seq, channel, draw) {
  const all = await store.listMessages(0);
  const entries = all.filter((m) => m.meta
    && m.meta.type === 'lottery_entry'
    && Number(m.meta.inviteSeq) === seq);
  const pulls = all.filter((m) => m.meta
    && m.meta.type === 'lottery_pull'
    && Number(m.meta.inviteSeq) === seq);
  const seen = new Set();
  const uniq = [];
  for (const m of [...entries, ...pulls]) {
    const list = m.meta.type === 'lottery_pull'
      ? (Array.isArray(m.meta.members) ? m.meta.members : [])
      : [{ characterId: m.meta.characterId, name: m.meta.name }];
    for (const x of list) {
      const id = String(x.characterId || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      uniq.push({ characterId: id, name: String(x.name || '') });
    }
  }
  if (!uniq.length) throw httpError(400, '还没有人报名');

  const inv = all.find((m) => Number(m.seq) === seq);
  const title = inv && inv.meta ? String(inv.meta.title || '随机抽选') : '随机抽选';
  if (!draw || draw <= 0) {
    await appendMessage({
      kind: 'roll',
      author: '主持人',
      text: `「${title}」报名截止 · ${uniq.length} 人报名，本次仅报名、不抽取`,
      sender: '',
      channel,
      visibility: 'all',
      meta: {
        type: 'lottery_result',
        inviteSeq: seq,
        title,
        winners: [],
        total: uniq.length,
        gm: true,
      },
    });
    return { winners: [], total: uniq.length };
  }

  /* 不放回随机抽 draw 人（报名人数不足时全抽） */
  const picks = new Set();
  while (picks.size < Math.min(draw, uniq.length)) {
    picks.add(uniq[crypto.randomInt(0, uniq.length)].characterId);
  }
  const winners = uniq.filter((x) => picks.has(x.characterId));

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    text: `「${title}」开奖 · ${uniq.length} 人报名，抽中 ${winners.map((x) => x.name).join('、')}！`,
    sender: '',
    channel,
    visibility: 'all',
    meta: {
      type: 'lottery_result',
      inviteSeq: seq,
      title,
      winners,
      winner: winners[0] || null,
      total: uniq.length,
      gm: true,
    },
  });

  return { winners, total: uniq.length };
}

/** 即时战斗（快速战斗小游戏）：主持人发一张邀请卡到当前频道，玩家点卡片加入游玩。
 *  游戏本体走 /ward/ 独立服务，房间按频道隔离；这里只负责发消息卡。 */
async function duelInvite(body) {
  const room = await requireDmForCombat(body);
  const title = String(body.title || '快速战斗').slice(0, 40) || '快速战斗';
  const enemy = String(body.enemy || '未知怪谈').slice(0, 18) || '未知怪谈';
  const channel = String(body.channel || 'main');
  const hp = clampInt(body.hp, 0, 9999, 0);
  const dc = clampInt(body.dc, 1, 6, 4);
  const damage = clampInt(body.damage, 1, 99, 1);
  const bossCD = clampInt(body.bossCD, 1, 60, 5);
  const playerCD = clampInt(body.playerCD, 1, 60, 5);
  const time = clampInt(body.time, 0, 3600, 0);
  const maxPlayers = clampInt(body.maxPlayers, 1, 20, 10);
  const auto = body.auto === true || body.auto === 'true';

  await appendMessage({
    kind: 'roll',
    author: '主持人',
    text: `${title} · 对手：${enemy} · 上限 ${maxPlayers} 人 · 点卡片加入游戏`,
    sender: String(body.clientId || ''),
    channel,
    visibility: 'all',
    meta: { type: 'duel_invite', title, enemy, hp, dc, damage, bossCD, playerCD, time, maxPlayers, auto, channel, gm: true },
  });
  return { title, enemy, channel, hp, dc, damage, bossCD, playerCD, time, maxPlayers, auto };
}

/** 进入下一轮：轮次 +1，清掉逐个推进的位置 */
async function combatNextRound(body) {
  const room = await requireDmForCombat(body);
  const combat = room.combat;
  if (!combat.active || !combat.order.length) throw httpError(400, '当前没有进行中的战斗');

  combat.round += 1;
  combat.turn = firstPcTurn(combat.order);
  combat.talkers = combat.order[combat.turn] && combat.order[combat.turn].kind === 'pc'
    ? [combat.order[combat.turn].id] : [];
  combat.acting = combat.order[combat.turn] && combat.order[combat.turn].kind === 'pc'
    ? [combat.order[combat.turn].id] : [];
  const sanChanged = sanRoundTick(room);
  await syncSanToCharacters(room);
  await store.saveState(room);
  await systemMessage(`第 ${combat.round} 轮开始`, body.channel);
  if (sanChanged.length) await systemMessage(sanTickText(combat.round, sanChanged), body.channel);
  return combat;
}

async function combatEnd(body) {
  const room = await requireDmForCombat(body);
  if (!room.combat.active) throw httpError(400, '当前没有进行中的战斗');
  room.combat = defaultCombat();
  await store.saveState(room);
  await systemMessage('战斗结束', body.channel);
  return room.combat;
}

/**
 * 战斗里已经没有能继续行动的玩家（全员催眠 / 倒下）：自动结束战斗，
 * 并在聊天室推一条「全员失败」系统消息。有 PC 参战但还有人能打就不动。
 */
async function endCombatIfNoPc(room, channel) {
  const cb = room && room.combat;
  if (!cb || !cb.active) return false;
  const pcs = (cb.order || []).filter((o) => o.kind === 'pc');
  if (!pcs.length) return false;
  const able = pcs.some((o) => Number(o.hp) > 0 && !o.hypnotized);
  if (able) return false;
  const ch = channel || cb.channel || 'main';
  /* 全员是「主动入梦」= 无伤通关；其余情况算全员失败 */
  const allSlept = pcs.every((o) => o.slept);
  room.combat = defaultCombat();
  await store.saveState(room);
  await systemMessage(allSlept
    ? '全员入梦 · 本轮无伤通关，战斗结束'
    : '全员失败 · 已经没有人能继续战斗，战斗结束', ch);
  return true;
}

/** 主持人小挂件：从本场能行动的玩家里随机抽一个，结果发到聊天室 */
async function combatRandomPc(body) {
  const room = await requireDmForCombat(body);
  const cb = room.combat;
  if (!cb || !cb.active) throw httpError(400, '没有进行中的战斗');
  const pool = (cb.order || []).filter((o) => o.kind === 'pc' && Number(o.hp) > 0 && !o.hypnotized);
  if (!pool.length) throw httpError(400, '没有能行动的玩家');
  const pick = pool[crypto.randomInt(0, pool.length)];
  await systemMessage(`随机抽选 · 抽中 ${pick.name}`, body.channel || cb.channel || 'main');
  return { id: pick.id, refId: pick.refId || '', name: pick.name, total: pool.length };
}

async function combatPatch(body) {
  const room = await store.loadState();
  const combat = room.combat;
  if (!combat.active) throw httpError(400, '当前没有进行中的战斗');

  let note = null;

  if (body.addMonster && body.addMonster.name) {
    const m = body.addMonster;
    const maxHp = clampInt(m.hp, 1, 9999, 10);
    combat.order.push({
      id: uid('e-'),
      refId: null,
      name: String(m.name).slice(0, 40),
      kind: 'monster',
      init: m.init === undefined || m.init === null || m.init === '' ? d6() : clampInt(m.init, -99, 99, 0),
      hp: maxHp,
      maxHp,
      ownerClientId: '',
    });
    combat.order.sort((a, b) => b.init - a.init);
    if (combat.turn >= combat.order.length) combat.turn = 0;
    note = `加入战斗：${m.name}（HP ${maxHp}，先攻 ${combat.order.find((o) => o.name === m.name)?.init ?? '?'}）`;
  } else {
    const targetId = String(body.targetId || '');
    const idx = combat.order.findIndex((o) => o.id === targetId || o.refId === targetId);
    if (idx < 0) throw httpError(404, '战斗中的目标不存在');
    const entry = combat.order[idx];

    if (body.remove) {
      combat.order.splice(idx, 1);
      /* 走掉的人从发言名单里剔掉 */
      if (Array.isArray(combat.talkers)) {
        combat.talkers = combat.talkers.filter((id) => combat.order.some((o) => o.id === id));
      }
      if (Array.isArray(combat.acting)) {
        combat.acting = combat.acting.filter((id) => combat.order.some((o) => o.id === id));
      }
      if (!combat.order.length) {
        room.combat = defaultCombat();
      } else if (combat.turn > idx) {
        combat.turn -= 1;
      } else if (combat.turn >= combat.order.length) {
        combat.turn = 0;
        combat.round += 1;
        const head = combat.order[0];
        combat.talkers = head && head.kind === 'pc' ? [head.id] : [];
        combat.acting = head && head.kind === 'pc' ? [head.id] : [];
      }
      note = `${entry.name} 退出战斗`;
    } else if (body.sanDelta !== undefined && body.sanDelta !== null && body.sanDelta !== '') {
      /* 快速改 SAN：0 就进入「被催眠」，和剧情杀 / BOSS 战前置保持一致 */
      const d = clampInt(body.sanDelta, -99, 99, 0);
      const before = entry.san === undefined || entry.san === null ? 3 : (Number(entry.san) || 0);
      entry.san = Math.max(0, Math.min(3, before + d));
      entry.hypnotized = entry.san <= 0;
      if (!entry.hypnotized) entry.slept = false;
      note = `${entry.name} SAN ${d > 0 ? '+' : ''}${d}（SAN ${entry.san}/3）${entry.hypnotized ? ' · 被催眠' : ''}`;

      if (entry.kind === 'pc' && entry.refId) {
        const chars = await store.listCharacters();
        const c = chars.find((x) => x.id === entry.refId);
        if (c) await store.patchCharacter(c.id, normalizeCharacter({ hp: entry.hp, san: entry.san }, c));
      }
    } else {
      let delta = 0;
      if (body.delta !== undefined && body.delta !== null && body.delta !== '') {
        delta = clampInt(body.delta, -999, 999, 0);
        entry.hp = Math.max(-99, Math.min(entry.maxHp, entry.hp + delta));
      } else if (body.hp !== undefined && body.hp !== null && body.hp !== '') {
        const next = clampInt(body.hp, -99, entry.maxHp, entry.hp);
        delta = next - entry.hp;
        entry.hp = next;
      }
      if (delta < 0) sanHitTick(room, entry);
      const sign = delta > 0 ? '+' : '';
      note = `${entry.name} ${delta >= 0 ? '回复' : '受到'} ${Math.abs(delta)} 点${delta >= 0 ? '' : '伤害'}（HP ${entry.hp}/${entry.maxHp}）${sign}`;

      // 同步到角色卡
      if (entry.kind === 'pc' && entry.refId) {
        const chars = await store.listCharacters();
        const c = chars.find((x) => x.id === entry.refId);
        if (c) {
          const merged = normalizeCharacter({ hp: entry.hp, san: entry.san }, c);
          await store.patchCharacter(c.id, merged);
        }
      }
    }
  }

  await store.saveState(room);
  if (note) await systemMessage(note, body.channel);
  /* 改完 HP/SAN 后可能已经全员倒下 / 催眠：自动结束并提示全员失败 */
  if (await endCombatIfNoPc(room, body.channel)) return room.combat;
  return room.combat;
}

/* ------------------------------ 频道 ------------------------------ */

async function channelCreate(body) {
  const room = await store.loadState();
  const name = String(body.name || '').trim().slice(0, 20) || '新频道';
  const ch = { id: uid('ch-'), name };
  room.channels.push(ch);
  await store.saveState(room);
  await systemMessage(`新建频道〔${name}〕`, ch.id);
  return { channel: ch, channels: room.channels };
}

async function channelRename(body) {
  const room = await store.loadState();
  const id = String(body.id || '');
  const name = String(body.name || '').trim().slice(0, 20);
  if (!name) throw httpError(400, '频道名不能为空');
  const ch = room.channels.find((c) => c.id === id);
  if (!ch) throw httpError(404, '频道不存在');
  /* 有主持人的频道：只有该频道的主持人能改名；没主持人的频道谁都可以（与新建一致） */
  const me = String(body.clientId || '');
  if (ch.dm && me && ch.dm.clientId !== me) throw httpError(403, '只有该频道的主持人可以改频道名');
  const old = ch.name;
  ch.name = name;
  await store.saveState(room);
  await systemMessage(`频道〔${old}〕改名为〔${name}〕`, id);
  return { channels: room.channels };
}

async function channelDelete(body) {
  const room = await store.loadState();
  const id = String(body.id || '');
  if (room.channels.length <= 1) throw httpError(400, '至少要保留一个频道');
  const idx = room.channels.findIndex((c) => c.id === id);
  if (idx < 0) throw httpError(404, '频道不存在');
  /* 频道删除权：该频道的主持人；没主持人的频道允许任意主持人（或任意人）删除 */
  const ch0 = room.channels[idx];
  const me = String(body.clientId || '');
  if (ch0.dm ? ch0.dm.clientId !== me : !(me && dmChannelsOf(room, me).length)) {
    throw httpError(403, '只有该频道的主持人可以删除频道');
  }
  /* 这个频道里有进行中的战斗就先别删：邀请卡、本轮进度都在这个频道里，
     删掉之后战斗面板会指向不存在的记录 */
  if (room.combat && room.combat.active && String(room.combat.channel || 'main') === id) {
    throw httpError(400, '这个频道里有进行中的战斗，先结束战斗再删频道');
  }

  const [removed] = room.channels.splice(idx, 1);
  const fallback = room.channels[0].id;
  await store.saveState(room);

  /* 删频道 = 连同这个频道的记录一起删（不做迁移） */
  const all = await store.listMessages(0);
  const gone = all.filter((m) => messageChannel(m) === id);
  for (const m of gone) await store.deleteMessage(m.seq);

  await systemMessage(`频道〔${removed.name}〕已删除，其中 ${gone.length} 条记录一并清除`, fallback);

  return { channels: room.channels, fallback, deleted: gone.length };
}

/* ------------------------------ 消息重排 ------------------------------ */

async function messageMove(body) {
  const seq = Number(body.seq);
  const targetSeq = body.targetSeq === undefined || body.targetSeq === null || body.targetSeq === ''
    ? null
    : Number(body.targetSeq);
  const position = body.position === 'after' ? 'after' : 'before';

  if (!Number.isFinite(seq)) throw httpError(400, '缺少 seq');

  /* 只有该频道的主持人可以重排消息；作者本人也不行。前端还要求先开「调整模式」 */
  const room = await store.loadState();
  const all = await store.listMessages(0);
  const moving = all.find((m) => Number(m.seq) === seq);
  if (!moving) throw httpError(404, '消息不存在');

  const channel = messageChannel(moving);
  const dmId = dmIdOf(room, channel) || '';
  const who = String(body.clientId || body.sender || '');
  if (!dmId) throw httpError(403, '这个频道还没有主持人，无法调整消息顺序。');
  if (who !== dmId) throw httpError(403, '只有该频道的主持人可以调整消息顺序。');
  const inChannel = all.filter((m) => messageChannel(m) === channel).sort(messageOrder);
  const rest = inChannel.filter((m) => Number(m.seq) !== seq);

  let insertAt = rest.length;
  if (targetSeq !== null) {
    const t = rest.findIndex((m) => Number(m.seq) === targetSeq);
    if (t >= 0) insertAt = position === 'after' ? t + 1 : t;
  }

  rest.splice(insertAt, 0, moving);

  await Promise.all(rest.map((m, i) => store.patchMessage(m.seq, { pos: i + 1 })));

  return {
    channel,
    order: rest.map((m) => m.seq),
  };
}

/* ------------------------------ 编辑 / 删除消息 ------------------------------ */

async function editMessage(body) {
  const seq = Number(body.seq);
  const sender = String(body.sender || '');
  const text = String(body.text == null ? '' : body.text).trim();
  if (!Number.isFinite(seq)) throw httpError(400, '缺少 seq');
  if (!text) throw httpError(400, '内容不能为空');

  const all = await store.listMessages(0);
  const msg = all.find((m) => Number(m.seq) === seq);
  if (!msg) throw httpError(404, '消息不存在');

  const room = await store.loadState();
  const dmId = dmIdOf(room, messageChannel(msg));
  if (msg.sender !== sender && sender !== dmId) throw httpError(403, '只能编辑自己发的消息');

  // 编辑只改正文，不再重新分段（否则一条会裂成多条）
  const meta = Object.assign({}, msg.meta || {}, { edited: true });
  const inline = rollInline(text);
  if (inline.length) meta.inline = inline;
  else delete meta.inline;

  await store.patchMessage(seq, { text: text.slice(0, 6000), meta });
  return { ok: true };
}

async function removeMessage(body) {
  const seq = Number(body.seq);
  const sender = String(body.sender || '');
  if (!Number.isFinite(seq)) throw httpError(400, '缺少 seq');

  const all = await store.listMessages(0);
  const msg = all.find((m) => Number(m.seq) === seq);
  if (!msg) throw httpError(404, '消息不存在');

  const room = await store.loadState();
  const dmId = dmIdOf(room, messageChannel(msg));
  if (msg.sender !== sender && sender !== dmId) throw httpError(403, '只能删除自己发的消息');

  await store.deleteMessage(seq);
  return { ok: true };
}

/* 撤回：只有作者本人能撤（主持人也不行），彻底移除，走 msgRev 增量同步让全员同步消失 */
async function recallMessage(body) {
  const seq = Number(body.seq);
  const sender = String(body.sender || '');
  if (!Number.isFinite(seq)) throw httpError(400, '缺少 seq');
  if (!sender) throw httpError(403, '只能撤回自己发的消息');

  const all = await store.listMessages(0);
  const msg = all.find((m) => Number(m.seq) === seq);
  if (!msg) throw httpError(404, '消息不存在');

  if (msg.sender !== sender) throw httpError(403, '只能撤回自己发的消息');

  await store.deleteMessage(seq);
  return { ok: true };
}

/* ------------------------------ 导出 ------------------------------ */

function buildExport(room, characters, messages, me) {
  const dmId = room.dm ? room.dm.clientId : null;
  const visible = messages.filter((m) => canSee(m, me, dmIdOf(room, messageChannel(m)) || dmId));

  const byChannel = new Map();
  for (const m of visible) {
    const ch = messageChannel(m);
    if (!byChannel.has(ch)) byChannel.set(ch, []);
    byChannel.get(ch).push(m);
  }

  const lines = [];
  lines.push('# 跑团记录');
  lines.push('');
  lines.push(`- 导出时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`);
  lines.push(`- 导出身份：${displayId(me)}${me && me === dmId ? '（主持人）' : ''}`);
  lines.push(`- 主持人：${room.dm ? (room.dm.name || displayId(room.dm.clientId)) : '无'}`);
  lines.push(`- 角色卡：${characters.length} 张 · 消息：${visible.length} 条`);
  lines.push('');
  lines.push('> 本文件已按导出身份的可见性裁剪；悄悄话与定向消息仅出现在有权查看的导出中。');
  lines.push('');

  const channels = room.channels.slice();
  for (const m of visible) {
    const ch = messageChannel(m);
    if (!channels.find((c) => c.id === ch)) channels.push({ id: ch, name: ch });
  }

  for (const ch of channels) {
    const list = (byChannel.get(ch.id) || []).slice().sort(messageOrder);
    if (!list.length) continue;

    lines.push(`## 〔${ch.name}〕`);
    lines.push('');

    for (const m of list) {
      const time = m.created_at
        ? new Date(m.created_at).toLocaleString('zh-CN', { hour12: false })
        : '';
      const label = exportLabel(m);
      const who = m.kind === 'system' ? '系统' : (m.author || '—');
      const flags = [];
      if (m.visibility === 'dm') flags.push('悄悄话·仅主持人');
      if (m.visibility === 'direct') {
        const names = (m.audience || []).map((id) => displayId(id)).join('、');
        flags.push(`定向·${names || '—'}`);
      }

      lines.push(`### ${who} · ${time} · [${label}]${flags.length ? ' · ' + flags.join(' · ') : ''}`);
      lines.push('');

      const text = String(m.text || '');
      for (const line of text.split('\n')) lines.push(`> ${line}`);
      lines.push('');

      if (m.meta && m.meta.type === 'check') {
        const meta = m.meta;
        lines.push(`- 检定：${meta.label} · ${meta.mode === 'adv' ? '优势' : meta.mode === 'dis' ? '劣势' : '普通'} · 掷骰 [${(meta.rolls || []).join(',')}] → ${meta.total}${meta.dc != null ? ` vs DC ${meta.dc} · ${meta.success ? '成功' : '失败'}` : ''}${meta.nat6 ? ' · 大成功' : ''}${meta.nat1 ? ' · 大失败' : ''}`);
        lines.push('');
      } else if (m.meta && m.meta.type === 'dice') {
        const meta = m.meta;
        lines.push(`- 掷骰：${meta.expr} · ${(meta.rolls || []).map((r) => `[${r.join(',')}]`).join(' / ')} → ${meta.total}`);
        lines.push('');
      } else if (m.meta && m.meta.type === 'monster_attack') {
        const meta = m.meta;
        const rolls = (Array.isArray(meta.rolls) && meta.rolls[0]) || [];
        lines.push(`- 怪物攻击：${meta.attacker || ''} ${meta.expr || ''} · [${rolls.join(',')}]`);
        for (const h of meta.hits || []) {
          lines.push(`  - ${h.name}：${(h.dice || []).join('+')} → 受 ${h.dmg} 伤（HP ${h.hp}/${h.maxHp}）`);
        }
        lines.push('');
      } else if (m.meta && m.meta.type === 'round_invite') {
        const meta = m.meta;
        const modeCn = ROUND_MODE_CN[meta.mode] || '掷骰';
        const rule = meta.mode === 'contest'
          ? (meta.team
            ? `全队合计 vs 系统 ${sysDiceText(sysDiceOf(meta))} = ${Number(meta.sysTotal) || 0}`
            : `系统 ${sysDiceText(sysDiceOf(meta))}`)
          : meta.mode === 'rps'
            ? '系统随机出拳'
            : (meta.dc ? `DC ${meta.dc}` : '不判 DC');
        lines.push(`- 本轮行动：${meta.label || modeCn}（${modeCn} · ${rule}）· ${(meta.targets || []).map((t) => t.name).join('、')}`);
        lines.push('');
      } else if (m.meta && m.meta.type === 'round_entry') {
        const meta = m.meta;
        if (meta.mode === 'rps') {
          lines.push(`- 猜拳：${meta.name} 出${RPS_CN[meta.hand] || '?'} vs 系统出${RPS_CN[meta.sysHand] || '?'} · ${meta.win ? '胜' : meta.tie ? '平' : '负'}`);
        } else if (meta.mode === 'contest' && meta.team) {
          lines.push(`- 全队拼点：${meta.name} 掷 ${meta.roll}`);
        } else if (meta.mode === 'contest') {
          lines.push(`- 拼点：${meta.name} ${meta.roll} vs 系统 ${meta.sysTotal} · ${meta.win ? '胜' : meta.tie ? '平' : '负'}`);
        } else {
          lines.push(`- 掷骰：${meta.name} ${meta.roll}${meta.dc ? ` vs DC ${meta.dc} · ${meta.win ? '成功' : '失败'}` : ''}`);
        }
        lines.push('');
      } else if (m.meta && m.meta.type === 'round_team') {
        const meta = m.meta;
        const who = (meta.members || []).map((x) => `${x.name} ${x.roll}`).join(' + ');
        lines.push(`- 全队拼点结算：${who} = ${meta.total} vs 系统 ${meta.sysTotal} · ${meta.win ? '胜' : meta.tie ? '平' : '负'}`);
        lines.push('');
      }
    }
  }

  if (!visible.length) lines.push('_（暂无可见记录）_');

  return lines.join('\n');
}

/* =========================================================================
 * 七、HTTP 路由
 * ========================================================================= */

/** nginx 会把论坛登录者的玩家名塞进 X-Forum-Player（URL 编码）。 */
function decodeForumHeader(raw) {
  const s = String(raw || '');
  if (!s) return '';
  let out = s;
  try { out = decodeURIComponent(s); } catch (err) { /* 原样 */ }
  return canonAccount(out);
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const q = url.searchParams;
  const method = req.method || 'GET';
  const forumPlayer = decodeForumHeader(req.headers['x-forum-player']);
  if (p === '/api/duel/stream' || p === '/api/duel/action') return duel.handle(req, res, url, forumPlayer);

  /* 主持人发言配图：一张图 + 可选附言，走全站统一压缩（image-compress.js） */
  if (p === '/api/dm-image' && method === 'POST') {
    const room = await store.loadState();
    const channel = String(q.get('channel') || 'main');
    const ch = room.channels.find((c) => c.id === channel);
    if (!ch) throw httpError(404, '频道不存在');
    const me = forumPlayer || String(q.get('me') || '');
    const dm = dmIdOf(room, channel);
    if (!dm || dm !== me) throw httpError(403, '只有本频道主持人可以发图');
    const LIMIT = 12 * 1024 * 1024;
    if (Number(req.headers['content-length']) > LIMIT) throw httpError(413, '图片不能超过 12 MB');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > LIMIT) throw httpError(413, '图片不能超过 12 MB');
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks);
    const out = await compressImageBuffer(raw);
    const filename = crypto.randomBytes(12).toString('hex') + '.' + out.ext;
    await fs.promises.mkdir(DM_IMAGE_DIR, { recursive: true });
    await fs.promises.writeFile(path.join(DM_IMAGE_DIR, filename), out.buf, { flag: 'wx' });
    const urlPath = '/dm-images/' + filename;
    const caption = String(q.get('text') || '').slice(0, 500);
    const author = ch.dm && ch.dm.name ? ch.dm.name : displayId(me);
    const msg = await appendMessage({
      kind: 'system',
      author,
      role: 'system',
      text: caption || `${author} 发送了一张图片`,
      sender: me,
      channel,
      visibility: 'all',
      meta: { type: 'dm_image', image: urlPath, gm: true },
    });
    return json(res, 200, { message: msg, image: urlPath });
  }

  /* ---------- GET /api/emojis ---------- */
  if (p === '/api/emojis' && method === 'GET') {
    return json(res, 200, readForumEmojis());
  }

  /* ---------- GET /api/state ---------- */
  if (p === '/api/state' && method === 'GET') {
    const me = q.get('bootstrap') === '1' && forumPlayer ? forumPlayer : canonAccount(String(q.get('me') || ''));
    const since = Number(q.get('since') || 0);
    const requestedChannel = String(q.get('channel') || '').trim();
    const forceChannel = q.get('force') === '1';

    const room = await store.loadState();
    const dmId = room.dm ? room.dm.clientId : null;
    const dmChannels = me ? dmChannelsOf(room, me) : [];
    const isDmMe = Boolean(me && me === dmId);   /* 旧字段：主频道主持人 */

    /* 折叠 / 编辑 / 删除 / 改顺序不会改变 maxSeq：只把被改动的那几条附进增量，
       不用为了一条老消息把 1500 条全量重下 */
    const serverMRev = Number(store.msgRev || 0);
    const clientMRev = Number(q.get('mrev') || 0);
    const hasMRev = q.has('mrev');
    const touchedByRev = store.touchedByRev instanceof Map ? store.touchedByRev : new Map();
    const touchedSeqs = new Set();
    if (hasMRev && clientMRev < serverMRev) {
      for (const [r, seqs] of touchedByRev) {
        if (r > clientMRev) for (const seq of seqs) touchedSeqs.add(seq);
      }
    }
    /* 服务端重启会让 msgRev 归零，客户端版本反而更大：这时也必须全量对齐一次 */
    let forceFull = hasMRev && clientMRev > serverMRev;
    /* 客户端落后太多、改动记录已被淘汰：同样退化成一次性全量对齐 */
    if (hasMRev && clientMRev < serverMRev && touchedByRev.size) {
      const firstRev = touchedByRev.keys().next().value;
      if (firstRev > clientMRev + 1) forceFull = true;
    }

    /* 全量快照只发「点开的那个频道」；增量（since>0）跨所有频道发，多窗格才不会漏消息。
       首次进入前端还没有真实频道 ID，传来的 channel 匹配不到时退回第一个频道，绝不退化成全量。 */
    const validChannel = room.channels.some((c) => c.id === requestedChannel);
    const channelFilter = (since <= 0 || forceFull || forceChannel)
      ? (validChannel ? requestedChannel : (q.has('channel') ? (room.channels[0]?.id || '') : ''))
      : '';

    /* 指纹与增量不再克隆全量消息：角色卡 / 房间状态用 store 的序列化缓存，
       maxSeq 用计数器。这条路径每 2.5 秒被每个客户端走一次，必须便宜。 */
    const roomJsonDm = await store.getRoomJson(true);
    const roomJsonPlayer = await store.getRoomJson(false);
    const charsJson = await store.getCharsViewJson();
    const maxSeq = await store.getMaxSeq();
    const isAnyDm = dmChannels.length > 0;   /* 我是某（些）频道的主持人 */
    const roomJson = isAnyDm ? roomJsonDm : roomJsonPlayer;

    /* rev：消息游标 + 房间状态。角色卡单独用 crev，改卡不再连带全量重拉。 */
    const rev = crypto.createHash('md5')
      .update(String(maxSeq)).update(':').update(String(serverMRev)).update('|')
      .update(roomJson)
      .digest('hex').slice(0, 16);
    const charsRev = crypto.createHash('md5').update(charsJson).digest('hex').slice(0, 16);

    const revFromClient = String(q.get('rev') || '');
    const hasCrev = q.has('crev');
    const crevFromClient = String(q.get('crev') || '');

    /* 全对上了：几十字节的 nochange，消息 / 房间 / 角色卡一个字节都不发 */
    if (!forceChannel && revFromClient && revFromClient === rev && hasCrev && crevFromClient === charsRev) {
      return json(res, 200, { nochange: true, rev, charsRev, maxSeq, msgRev: serverMRev, pageVer: indexEtag() });
    }

    /* 房间和消息没变、只有角色卡变了：只补发角色卡，不碰消息和房间 */
    if (!forceChannel && revFromClient && revFromClient === rev && hasCrev) {
      return json(res, 200, {
        characters: JSON.parse(charsJson),
        charsRev, rev, msgRev: serverMRev, maxSeq,
        you: { clientId: me, isDm: isDmMe, dmChannels },
        pageVer: indexEtag(),
        serverTime: nowISO(),
      });
    }

    /* 老消息被改动：被折叠/编辑/删除的那几条附进增量（不在 since 范围内才补） */
    const allBase = await store.listMessages(since > 0 && !forceFull ? since : 0);
    const base = channelFilter ? allBase.filter((m) => messageChannel(m) === channelFilter) : allBase;
    const baseSeqs = new Set(base.map((m) => Number(m.seq)));
    const patched = [];
    for (const seq of touchedSeqs) {
      if (baseSeqs.has(seq)) continue;
      const found = await store.getMessage(seq);
      patched.push(found || { seq, __deleted: true });
    }
    const messages = base.concat(patched);

    /* 消息可见性：每个频道用该频道的主持人来判断（A 频道的主持人看不到 B 频道的 dm 悄悄话，除非他也是 B 的主持人） */
    const visibleForYou = messages.filter((m) => {
      const chDmId = dmIdOf(room, messageChannel(m));
      return canSee(m, me, chDmId || dmId);
    });
    const charsChanged = !hasCrev || crevFromClient !== charsRev;

    const payload = {
      messages: isAnyDm ? visibleForYou : visibleForYou.map(maskDarkRoll),
      loadedChannel: channelFilter || null,
      maxSeq,
      state: JSON.parse(roomJson),
      /* 论坛登录态带过来的玩家名；为空表示直接访问（没走论坛网关） */
      forumPlayer,
      mode: USE_DB ? 'db' : 'memory',
      rev,
      charsRev,
      msgRev: serverMRev,
      resync: forceFull,
      you: { clientId: me, isDm: isDmMe, dmChannels },
      pageVer: indexEtag(),
      serverTime: nowISO(),
    };
    if (charsChanged) payload.characters = JSON.parse(charsJson);
    /* 静态规则表是常量：带 crev 的新客户端只在首次进入时收到，之后不再重复下发 */
    if (!hasCrev) {
      payload.abilities = ABILITIES;
      payload.skills = SKILLS;
      payload.classes = CLASSES;
      /* 怪啖规则 */
      payload.buffs = BUFFS;
      payload.conditions = CONDITIONS;
    }
    /* 道具定义随每次 state 下发（体积极小，保证老客户端升级后立刻拿到） */
    payload.items = ITEMS;
    return json(res, 200, payload);
  }

  /* ---------- GET /api/export ---------- */
  if (p === '/api/export' && method === 'GET') {
    const me = canonAccount(String(q.get('me') || ''));
    const [room, characters, allMessages] = await Promise.all([
      store.loadState(),
      store.listCharacters(),
      store.listMessages(0),
    ]);

    const md = buildExport(room, characters, allMessages, me);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const filename = `跑团记录-${stamp}.md`;
    const body = Buffer.from(md, 'utf8');

    res.writeHead(200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Length': body.length,
      'Content-Disposition': `attachment; filename="dnd-log.md"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store',
    });
    return res.end(body);
  }

  /* ---------- POST 路由 ---------- */
  if (method !== 'POST') throw httpError(404, '未知接口');

  const body = await readBody(req);
  canonBody(body);

  switch (p) {
    case '/api/dm': {
      /* 主持人按频道认领：body.channel 指定频道；不传则用主频道（第一个频道） */
      const room = await store.loadState();
      const clientId = String(body.clientId || '');
      const release = Boolean(body.release);
      const channelId = String(body.channel || '') || (room.channels[0] ? room.channels[0].id : 'main');
      const ch = room.channels.find((c) => c.id === channelId);
      if (!ch) throw httpError(404, '频道不存在');

      if (release || !clientId) {
        const old = ch.dm;
        ch.dm = null;
        if (room.channels[0] === ch) room.dm = null;
        await store.saveState(room);
        if (old) await systemMessage(`主持人（${old.name || displayId(old.clientId)}）释放了〔${ch.name}〕的主持人身份`, channelId);
        return json(res, 200, { dm: null, channel: channelId, state: room });
      }

      if (ch.dm && ch.dm.clientId !== clientId) {
        throw httpError(409, `〔${ch.name}〕的主持人已由 ${ch.dm.name || displayId(ch.dm.clientId)} 担任`);
      }

      ch.dm = { clientId, name: String(body.name || displayId(clientId)).slice(0, 24) };
      if (room.channels[0] === ch) room.dm = ch.dm;
      await store.saveState(room);
      await systemMessage(`${ch.dm.name} 认领了〔${ch.name}〕的主持人`, channelId);
      return json(res, 200, { dm: ch.dm, channel: channelId, state: room });
    }

    /* 申请成为本频道主持人：频道已有主持人时，玩家提交申请，由现任主持人同意移交 */
    case '/api/dm/apply': {
      const room = await store.loadState();
      const clientId = String(body.clientId || '');
      const channelId = String(body.channel || '') || (room.channels[0] ? room.channels[0].id : 'main');
      const ch = room.channels.find((c) => c.id === channelId);
      if (!ch) throw httpError(404, '频道不存在');
      if (!clientId) throw httpError(400, '参数不全');
      if (ch.dm && ch.dm.clientId === clientId) throw httpError(403, '你已经是本频道主持人');
      const all = await store.listMessages(0);
      if (all.some((m) => m.meta && m.meta.type === 'dm_apply'
        && !m.meta.done && String(m.meta.channel || messageChannel(m)) === channelId
        && String(m.meta.applicant || '') === clientId)) {
        throw httpError(409, '已经提交申请，请等主持人处理');
      }
      const name = String(body.name || displayId(clientId)).slice(0, 24);
      const msg = await appendMessage({
        kind: 'roll',
        author: name,
        text: `${name} 申请担任〔${ch.name}〕的主持人`,
        sender: clientId,
        channel: channelId,
        visibility: 'all',
        meta: { type: 'dm_apply', channel: channelId, applicant: clientId, name, done: false },
      });
      return json(res, 200, { message: msg });
    }

    /* 现任主持人同意移交（或婉拒）申请 */
    case '/api/dm/approve': {
      const seq = Number(body.seq);
      const by = String(body.clientId || '');
      const reject = Boolean(body.reject);
      if (!seq) throw httpError(400, '参数不全');
      const all = await store.listMessages(0);
      const app = all.find((m) => Number(m.seq) === seq && m.meta && m.meta.type === 'dm_apply');
      if (!app) throw httpError(404, '这份申请不存在');
      const chId = String(app.meta.channel || messageChannel(app));
      const room = await store.loadState();
      const ch = room.channels.find((c) => c.id === chId);
      const dm = ch ? dmIdOf(room, chId) : null;
      if (!ch || !dm || dm !== by) throw httpError(403, '只有本频道主持人能处理申请');
      if (app.meta.done) throw httpError(403, '这份申请已处理');
      for (const m of all) {
        if (m.meta && m.meta.type === 'dm_apply' && !m.meta.done
          && String(m.meta.channel || messageChannel(m)) === chId) {
          await store.patchMessage(m.seq, { meta: Object.assign({}, m.meta, { done: true }) });
        }
      }
      const applicant = String(app.meta.applicant || '');
      const applicantName = String(app.meta.name || displayId(applicant));
      if (reject) {
        await systemMessage(`${applicantName} 的主持人申请已被婉拒`, chId);
        return json(res, 200, { ok: true });
      }
      ch.dm = { clientId: applicant, name: applicantName.slice(0, 24) };
      if (room.channels[0] === ch) room.dm = ch.dm;
      await store.saveState(room);
      await systemMessage(`${ch.dm.name} 接任了〔${ch.name}〕的主持人`, chId);
      return json(res, 200, { dm: ch.dm, channel: chId });
    }

    /* 表情回应：同一个人点第二次就取消 */
    case '/api/reaction': {
      const seq = Number(body.seq);
      const emoji = String(body.emoji || '').slice(0, 8);
      const me = String(body.clientId || '');
      if (!seq || !emoji || !me) throw httpError(400, '参数不全');

      const all = await store.listMessages(0);
      const target = all.find((m) => Number(m.seq) === seq);
      if (!target) throw httpError(404, '消息不存在');

      const meta = Object.assign({}, target.meta || {});
      const reactions = Object.assign({}, meta.reactions || {});
      const list = Array.isArray(reactions[emoji]) ? reactions[emoji].slice() : [];
      const idx = list.indexOf(me);
      if (idx >= 0) list.splice(idx, 1);
      else list.push(me);
      if (list.length) reactions[emoji] = list;
      else delete reactions[emoji];
      meta.reactions = reactions;

      const saved = await store.patchMessage(seq, { meta });
      return json(res, 200, { message: saved });
    }

    case '/api/character': {
      const saved = await createCharacter(body);
      return json(res, 200, { character: characterView(saved) });
    }

    case '/api/character/update': {
      const saved = await updateCharacter(body);
      return json(res, 200, { character: characterView(saved) });
    }

    case '/api/character/delete': {
      const out = await deleteCharacter(body);
      return json(res, 200, out);
    }

    /* 背包：主持人给予道具 / 玩家使用道具 */
    case '/api/inventory/grant': {
      const out = await inventoryGrant(body);
      return json(res, 200, out);
    }
    case '/api/inventory/use': {
      const out = await inventoryUse(body);
      return json(res, 200, out);
    }

    case '/api/gm/notes': {
      const out = await setGmNotes(body);
      return json(res, 200, out);
    }

    case '/api/announcement': {
      const out = await setAnnouncement(body);
      return json(res, 200, out);
    }

    case '/api/forum/sync': {
      const out = await syncForumCharacters();
      return json(res, 200, out);
    }

    case '/api/message': {
      const speaker = await resolveSpeaker(body);
      const room = await store.loadState();
      const msgChId = String(body.channel || 'main');
      const dmId = dmIdOf(room, msgChId);
      const sender = String(body.sender || '');

      /* 场景标记：只有该频道的主持人能发，强制成 system 类型 */
      const isScene = Boolean(body.scene && dmId && sender === dmId);

      const kind = isScene ? 'system' : normalizeKind(body.kind);
      /* 第二人格（皮埃罗）：由发言栏上的「皮埃罗」按钮显式选择 kind='alt'，任何身份都能用。
         altEnabled 仅用于 auto 模式下【】的自动拆分，仍只对罗明卡生效（与前端预览一致）。 */
      const altEnabled = Boolean(speaker && String(speaker.id) === ALT_CHAR_ID);
      const segs = buildSegments(body.text, kind, altEnabled);
      if (!segs.length) throw httpError(400, '消息不能为空');
      /* 「皮埃罗」仅罗明卡可用，其余角色卡一律拒绝 */
      if (segs.some((s) => s.kind === 'alt') && !(speaker && String(speaker.id) === ALT_CHAR_ID)) {
        throw httpError(403, '「皮埃罗」只有罗明的卡能用');
      }

      /* 传了角色卡却解析不出来 = 冒用别人的卡（含 NPC），直接拒绝 */
      if (String(body.characterId || '').trim() && !speaker) {
        throw httpError(403, '无权使用这张角色卡');
      }

      /* 战斗禁言：默认皮上/皮下都不禁；只有主持人在面板勾了对应禁言，
         且消息就发在战斗所在频道，才按「被点名才能发言」限制。
         别的频道、悄悄话一律不受影响。 */
      const cb = room.combat;
      const msgCh = String(body.channel || 'main');
      const inCombatCh = Boolean(cb && cb.active && cb.channel && String(cb.channel) === msgCh);
      const lockOoc = Boolean(cb && cb.lockOoc === true);
      const lockIc = Boolean(cb && cb.lockIc === true);
      const metaTalk = (kind === 'ooc' && !lockOoc)
        || ((kind === 'ic' || kind === 'emote' || kind === 'alt') && !lockIc)
        || body.visibility === 'direct' || body.visibility === 'dm';
      if (dmId && sender !== dmId && inCombatCh && !metaTalk) {
        const blocked = speaker
          ? combatSpeechBlock(room, msgCh, speaker.id)
          : (kind === 'ooc'
            ? '战斗进行中，「皮下」已禁言，等主持人点名'
            : (kind === 'ic' || kind === 'emote' || kind === 'alt'
              ? '战斗进行中，「皮上」已禁言，等主持人点名'
              : '战斗进行中，先用参战角色卡发言'));
        if (blocked) throw httpError(403, blocked);
      }

      const baseMeta = speaker ? { characterId: speaker.id, avatar: speaker.avatar || '' } : {};
      // 主持人标签：自己玩家名 / NPC / 怪谈（unknown）都带，代别的真人玩家名时不带
      if (gmTagOf(sender, dmId, speaker)) baseMeta.gm = true;
      // 场景分隔标记（只有主持人能发）
      if (isScene) baseMeta.scene = true;
      if (isScene && Number.isSafeInteger(body.liveInvite)) {
        const until=body.liveInvite;
        if(until<=Date.now()||until>Date.now()+301000)throw httpError(400,'邀请已过期，请重新邀请');
        baseMeta.liveInvite=until;
      }

      // 回复：把被引用的消息做个快照，原消息删了引用也不会瞎
      // 皮下（ooc）是提示行，和系统消息一样不可回复，直接忽略
      if (body.replyTo) {
        const all = await store.listMessages(0);
        const target = all.find((m) => Number(m.seq) === Number(body.replyTo));
        if (target && target.kind !== 'ooc' && canSee(target, sender, dmId)) {
          baseMeta.reply = {
            seq: target.seq,
            author: String(target.author || ''),
            text: String(target.text || '').slice(0, 120),
          };
        }
      }

      // 一段一条消息，按顺序落库，保证 seq / pos 连续
      const created = [];
      let firstSeg = true;
      for (const seg of segs) {
        const inline = rollInline(seg.text);
        const meta = Object.assign({}, baseMeta);
        if (!firstSeg) delete meta.reply; // 引用只挂在第一段
        firstSeg = false;
        if (inline.length) meta.inline = inline;
        /* 第二人格正文深棕：alt 段，或罗明开关开启时的角色发言/动作 */
        if (seg.alt || seg.kind === 'alt') meta.alt = true;
        created.push(await appendMessage({
          kind: seg.kind,
          author: speaker ? speaker.name : body.author,
          role: speaker ? 'pc' : body.role,
          text: seg.text,
          sender: body.sender,
          channel: body.channel,
          visibility: body.visibility,
          audience: body.audience,
          meta,
        }));
      }
      return json(res, 200, { messages: created, message: created[0] });
    }

    case '/api/preview': {
      const kind = normalizeKind(body.kind);
      return json(res, 200, {
        kind,
        auto: kind === 'auto',
        segments: buildSegments(body.text, kind, Boolean(body.altEnabled)),
        inline: scanInline(body.text),
      });
    }

    case '/api/rescue': {
      const out = await rescueCharacter(body);
      return json(res, 200, out);
    }

    case '/api/damage': {
      const out = await doDamage(body);
      /* 成就联动：跑团桌掷出最大面 → 通知论坛解锁「天选之人」（仅通知，失败静默） */
      if (forumPlayer && out && out.result) {
        try {
          const groups = (out.result.parsed && out.result.parsed.groups) || [];
          const rolls = out.result.rolls || [];
          const hitMax = groups.some((g, gi) => {
            const sides = Number(g.sides) || 0;
            const dice = rolls[gi] || [];
            return sides > 1 && dice.some(v => Number(v) === sides);
          });
          if (hitMax) {
            fetch('http://127.0.0.1:8787/api/internal/achievement', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ secret: 'fanta-trpg-20261208', player: forumPlayer, id: 'dice_max' })
            }).catch(() => {});
          }
        } catch (err) { /* 成就通知失败不影响掷骰 */ }
      }
      return json(res, 200, out);
    }

    case '/api/attack': {
      const out = await rollAttack(body);
      return json(res, 200, out);
    }

    case '/api/death-save': {
      const out = await deathSaveRoll(body);
      return json(res, 200, out);
    }

    case '/api/rest': {
      const out = await partyRest(body);
      return json(res, 200, out);
    }

    case '/api/combat/start': {
      const combat = await combatStart(body);
      return json(res, 200, { combat });
    }

    case '/api/combat/next': {
      const combat = await combatNext(body);
      return json(res, 200, { combat });
    }

    case '/api/combat/turn': {
      const out = await combatSetTurn(body);
      return json(res, 200, out);
    }

    case '/api/combat/next-round': {
      const out = await combatNextRound(body);
      return json(res, 200, out);
    }

    case '/api/combat/san-refill': {
      const out = await combatSanRefill(body);
      return json(res, 200, out);
    }

    /* 剧情杀：主持人替玩家执行「主动入梦」（= 主动陷入催眠，本轮无伤） */
    case '/api/combat/sleep': {
      const out = await combatSleep(body);
      return json(res, 200, out);
    }

    /* 玩家点「我 RP 完了（结束本回合）」→ 通知主持人 */
    case '/api/combat/rp-done': {
      const out = await combatRpDone(body);
      return json(res, 200, out);
    }

    /* 主持人小挂件：随机抽一名参战玩家 */
    case '/api/combat/random-pc': {
      const out = await combatRandomPc(body);
      return json(res, 200, out);
    }

    case '/api/rps/invite': {
      const out = await rpsInvite(body);
      return json(res, 200, out);
    }

    case '/api/rps/join': {
      const out = await rpsJoin(body);
      return json(res, 200, out);
    }

    case '/api/contest/invite': {
      const out = await contestInvite(body);
      return json(res, 200, out);
    }

    case '/api/contest/join': {
      const out = await contestJoin(body);
      return json(res, 200, out);
    }

    /* 骰子邀请（独立小功能）：主持人发邀请 / 玩家（或代掷）掷骰 */
    case '/api/diceinvite/send': return json(res, 200, await diceInviteSend(body));
    case '/api/diceinvite/roll': return json(res, 200, await diceInviteRoll(body));
    case '/api/healdice': return json(res, 200, await healDiceRoll(body));

    case '/api/combat/round': {
      const out = await combatRoundInvite(body);
      return json(res, 200, out);
    }

    case '/api/combat/round/join': {
      const out = await combatRoundJoin(body);
      return json(res, 200, out);
    }

    case '/api/combat/round/gamble': {
      const out = await combatRoundGamble(body);
      return json(res, 200, out);
    }

    case '/api/lottery/open': {
      const out = await lotteryOpen(body);
      return json(res, 200, out);
    }

    case '/api/lottery/join': {
      const out = await lotteryJoin(body);
      return json(res, 200, out);
    }

    case '/api/lottery/close': {
      const out = await lotteryClose(body);
      return json(res, 200, out);
    }

    case '/api/lottery/pull': {
      const out = await lotteryPull(body);
      return json(res, 200, out);
    }

    case '/api/duel/invite': {
      const out = await duelInvite(body);
      return json(res, 200, out);
    }

    case '/api/combat/contest': {
      const out = await combatContest(body);
      return json(res, 200, out);
    }

    case '/api/combat/end': {
      const combat = await combatEnd(body);
      return json(res, 200, { combat });
    }

    case '/api/combat/patch': {
      const combat = await combatPatch(body);
      return json(res, 200, { combat });
    }

    case '/api/character/adjust': {
      const out = await adjustCharacterValue(body);
      return json(res, 200, out);
    }

    case '/api/combat/monster-attack': {
      const out = await monsterAttack(body);
      return json(res, 200, out);
    }

    /* 怪物攻击（拼点制）：攻击骰只用于拼点，玩家自己掷 1d6 抵挡 */
    case '/api/combat/monster-contest': return json(res, 200, await monsterContest(body));
    case '/api/combat/monster-contest/join': return json(res, 200, await monsterContestJoin(body));

    case '/api/combat/plotkill': {
      const out = await combatPlotKill(body);
      return json(res, 200, out);
    }

    /* ---- 游戏模式 / 伪梦神 BOSS 战 ---- */
    case '/api/combat/gamemode': return json(res, 200, await combatGameMode(body));
    case '/api/combat/ooclock': return json(res, 200, await combatOocLock(body));
    case '/api/combat/iclock': return json(res, 200, await combatIcLock(body));
    case '/api/boss/wake': return json(res, 200, await bossWake(body));
    case '/api/boss/wake-roll': return json(res, 200, await bossWakeRoll(body));
    case '/api/boss/round': return json(res, 200, await bossStage1Round(body));
    case '/api/boss/join': return json(res, 200, await bossStage1Join(body));
    case '/api/boss/resolve': return json(res, 200, await bossStage1Resolve(body));
    case '/api/boss/spirit': return json(res, 200, await bossPuppetAttack(body));
    case '/api/boss/spirit-roll': return json(res, 200, await bossSpiritRoll(body));
    case '/api/boss/player-phase': return json(res, 200, await bossPlayerPhase(body));
    case '/api/boss/player-attack': return json(res, 200, await bossPlayerAttack(body));
    case '/api/boss/final': return json(res, 200, await bossFinalInvite(body));
    case '/api/boss/final-roll': return json(res, 200, await bossFinalRoll(body));
    case '/api/boss/end': return json(res, 200, await bossEnd(body));

    case '/api/plotkill/resolve': return json(res, 200, await plotkillResolve(body));
    case '/api/plotkill/fanatics': return json(res, 200, await plotkillFanatics(body));

    case '/api/channel/create': {
      const out = await channelCreate(body);
      return json(res, 200, out);
    }

    case '/api/channel/rename': {
      const out = await channelRename(body);
      return json(res, 200, out);
    }

    case '/api/channel/delete': {
      const out = await channelDelete(body);
      return json(res, 200, out);
    }

    case '/api/message/move': {
      const out = await messageMove(body);
      return json(res, 200, out);
    }

    case '/api/message/update': {
      const out = await editMessage(body);
      return json(res, 200, out);
    }

    case '/api/message/fold': {
      const out = await foldMessage(body);
      return json(res, 200, out);
    }

    case '/api/message/delete': {
      const out = await removeMessage(body);
      return json(res, 200, out);
    }

    case '/api/message/recall': {
      const out = await recallMessage(body);
      return json(res, 200, out);
    }

    default:
      throw httpError(404, '未知接口');
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
};

/* 这些扩展名会做长缓存（头像文件名带版本号，替换后 URL 自动变化） */
const ASSET_EXT = new Set(['.webp', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.woff', '.woff2', '.ttf']);

/* 论坛表情图片：/emoji/<文件名> 直接读论坛表情目录，不复制一份 */
function serveForumEmoji(req, res, pathname) {
  const file = path.basename(decodeURIComponent(pathname));
  if (!file || file.includes('..')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('400');
  }
  const full = path.join(FORUM_EMOJI_DIR, file);
  fs.readFile(full, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'image/webp',
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=600',
    });
    res.end(buf);
  });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(path.resolve(ROOT))) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403');
  }

  fs.readFile(full, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    const ext = path.extname(full).toLowerCase();
    const isHtml = ext === '.html' || ext === '.htm';
    /* 所有静态资源都给 ETag：到期后浏览器带 If-None-Match 来问，没变就 304，
       只有几十字节的往返，避免整图整文件反复重下 */
    const etag = 'W/"' + crypto.createHash('md5').update(buf).digest('hex').slice(0, 16) + '"';
    if (etag && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' });
      return res.end();
    }
    sendBody(res, 200, buf, Object.assign({
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': buf.length,
      /* 头像副本有 ETag 兜底，缓存放宽到 1 小时；HTML 永远协商缓存 */
      'Cache-Control': ASSET_EXT.has(ext)
        ? 'public, max-age=3600'
        : (isHtml ? 'no-cache' : 'no-store, max-age=0'),
    }, { ETag: etag }));
  });
}

/* index.html 内容指纹（按 mtime 缓存，改动时重算）：
   作为 pageVer 随 /api/state 下发，客户端发现不一致就自动重载一次，
   部署新版本后不用再手动通知大家强刷 */
const INDEX_FILE = path.join(ROOT, 'index.html');
let _indexVer = { mtime: 0, etag: '' };
function indexEtag() {
  try {
    const st = fs.statSync(INDEX_FILE);
    if (st.mtimeMs !== _indexVer.mtime) {
      _indexVer.mtime = st.mtimeMs;
      _indexVer.etag = crypto.createHash('md5').update(fs.readFileSync(INDEX_FILE)).digest('hex').slice(0, 16);
    }
    return _indexVer.etag;
  } catch { return ''; }
}

migrateMaruNames().then((n) => {
  if (n) console.log('[migrate] 账号名 ⭕️maru⭕️ → maru，已更新 ' + n + ' 处');
}).catch((err) => console.warn('[migrate] 账号名迁移失败：' + err.message));

const server = http.createServer((req, res) => {  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400).end('bad request');
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      const status = err && err.status ? err.status : 500;
      if (status >= 500) console.error('[ERR]', req.method, url.pathname, err && err.message);
      if (!res.headersSent) {
        json(res, status, { error: (err && err.message) || '服务器错误' });
      } else {
        try { res.end(); } catch { /* ignore */ }
      }
    });
    return;
  }

  if (url.pathname.startsWith('/dm-images/')) {
    const name = url.pathname.slice('/dm-images/'.length);
    if (!/^[a-f0-9]{24}\.(png|jpg|webp|gif)$/.test(name) || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404); return res.end('Not found');
    }
    fs.readFile(path.join(DM_IMAGE_DIR, name), (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      const ct = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[path.extname(name).slice(1)];
      res.writeHead(200, { 'Content-Type': ct, 'Content-Length': data.length,
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=86400' });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
    return;
  }

  /* 论坛表情图片走独立目录转发 */
  if (url.pathname.startsWith('/emoji/')) {
    serveForumEmoji(req, res, url.pathname);
    return;
  }

  serveStatic(req, res, url.pathname);
});

async function autoImportForumCards() {
  if (!fs.existsSync(FORUM_DB_PATH)) return null;
  try {
    const chars = await store.listCharacters();
    if (chars.length) return null; // 已有数据就不覆盖，避免冲掉本地改动
    return await syncForumCharacters();
  } catch (err) {
    console.warn('  ! 论坛角色卡自动导入失败：' + err.message);
    return null;
  }
}

/* ---------------- 论坛数据随时同步 ----------------
 * db.json 的 mtime/大小一变就同步一次角色卡（新增 / 改名 / 换头像），
 * 不用玩家手动点「同步论坛卡」。论坛删用户不会删跑团里已有的卡。
 */
let forumStamp = '';
let forumSyncing = false;

function forumSignature() {
  try {
    const st = fs.statSync(FORUM_DB_PATH);
    return st.mtimeMs + ':' + st.size;
  } catch (err) {
    return '';
  }
}

async function watchForumChanges() {
  const sig = forumSignature();
  if (!sig || sig === forumStamp || forumSyncing) return;
  forumStamp = sig;
  forumSyncing = true;
  try {
    const out = await syncForumCharacters();
    if (out.created || out.refreshed) {
      console.log(`[forum] 自动同步：新增 ${out.created} 张、更新 ${out.refreshed} 张（共 ${out.cards}）`);
    }
  } catch (err) {
    console.warn('[forum] 自动同步失败：' + err.message);
  } finally {
    forumSyncing = false;
  }
}

async function main() {
  /* 退出/重启前把内存状态同步写盘（pm2 restart 发的是 SIGINT/SIGTERM） */
  ['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((sig) => {
    process.on(sig, () => {
      try { if (store && typeof store.flushNow === 'function') store.flushNow(); } catch (err) {}
      process.exit(0);
    });
  });

  const imported = await autoImportForumCards();

  /* 论坛账号 / 角色卡随时同步（20 秒检查一次 db.json 是否变动） */
  forumStamp = forumSignature();
  setInterval(() => { watchForumChanges(); }, 20000);

  server.listen(PORT, HOST, () => {
    const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log('');
    console.log('  单房间 · 怪啖跑团平台（1d6 规则）');
    console.log('  ─────────────────────────────');
    console.log(`  监听：http://${shown}:${PORT}`);
    console.log(`  存储：${USE_DB ? 'PostgREST（' + SUPABASE_URL + '）' : '文件（' + STORE_FILE + '）'}`);

    if (imported) {
      console.log(`  论坛卡：已导入 ${imported.cards} 张（跳过 ${imported.skipped} 个空/测试账号）`);
    } else if (fs.existsSync(FORUM_DB_PATH)) {
      console.log('  论坛卡：已有数据，跳过自动导入（侧栏「同步论坛卡」可手动刷新）');
    } else {
      console.log('  论坛卡：未找到 db.json，跳过导入');
    }

    console.log('');
    console.log('  打开页面后选「玩家名」作为账号，同名下的角色即你的角色卡。');
    console.log('');
  });
}

main();
