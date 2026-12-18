/**
 * 【全局状态管理与存档仓库模块 v2.1】
 * 与 index.html / map-engine.js / viewport-3d.js 状态契约完全对齐：
 * - state.meta: { currentRound, savedAt }
 * - state.globalResources: { scrollExp, scrollLevel, forceCommandInfinite, forceCommandCount, forceCommandMax, bossSearchProgress, diaries, shards }
 * - state.dungeon: { currentFloor, currentRoomId, floors: [...], crossFloorLinks: [...] }
 * - state.party: [...] (含 buffs: [] 与 avatar 裁剪参数)
 * - 无冗余日志数组
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.modules.store = (function () {
  const STORAGE_KEYS = {
    AUTO: "fanta_shuhai_v21_autosave",
    SLOT_PREFIX: "fanta_shuhai_v21_slot_"
  };

  let state = null;
  const ui = {
    theme: "surface",
    viewingFloor: 0,
    selectedRoomId: "0F-R1",
    hoveredRoomId: null,
    cameraMode: "iso3d", // "iso3d" | "single2d"
    viewMode: "gm", // "gm" | "player_fog"
    partyDockCollapsed: false,
    titleVisible: true,
    saveModalOpen: false,
    saveModalTab: "save",
    editingAvatarMemberId: null,
    lastDiceResult: null
  };

  const listeners = new Set();

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function notify(reason = "update") {
    if (state) syncDerivedFields(state);
    listeners.forEach((fn) => {
      try {
        fn(state, ui, reason);
      } catch (err) {
        console.error("[Store Listener Error]", err);
      }
    });
  }

  function computeScrollLevelInfo(exp) {
    const levels = window.FantaSandbox.config.rules.scrollLevels;
    let current = levels[0];
    for (const lv of levels) {
      if (exp >= lv.minExp) current = lv;
    }
    const nextLv = levels.find((l) => l.level === current.level + 1) || null;
    return {
      ...current,
      exp,
      nextMinExp: nextLv ? nextLv.minExp : 15
    };
  }

  function syncDerivedFields(st) {
    if (!st || !st.globalResources) return;
    const lv = computeScrollLevelInfo(st.globalResources.scrollExp || 0);
    st.globalResources.scrollLevel = lv.level;
    if (st.dungeon && Array.isArray(st.dungeon.floors)) {
      const prevDiscovered = (st.dungeon.crossFloorLinks || [])
        .filter((l) => l.discovered)
        .map((l) => l.id);
      st.dungeon.crossFloorLinks = window.FantaSandbox.modules.mapEngine.rebuildCrossFloorLinks(
        st.dungeon.floors,
        prevDiscovered
      );
    }
  }

  function normalizePartyData(partyArr) {
    if (!Array.isArray(partyArr)) return;
    partyArr.forEach((m) => {
      if (!Array.isArray(m.buffs)) m.buffs = [];
      if (!Array.isArray(m.equipments)) m.equipments = [null, null, null];
      if (m.player === "随行委托人(皮埃罗)") m.player = "";
      m.avatar = Object.assign(
        {
          cropZoom: 1,
          cropPanX: 0,
          cropPanY: 0
        },
        m.avatar || {}
      );
    });
  }

  async function ensureDefaultAvatars(partyArr) {
    const avatarMod = window.FantaSandbox.modules.avatarHalftone;
    const partyCfg = window.FantaSandbox.config.party;
    if (!avatarMod || !partyArr) return;

    for (const member of partyArr) {
      if (!member.avatar) {
        member.avatar = {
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
        };
      }
      if (!member.avatar.sourceDataUrl && member.id === "npc_luoming") {
        member.avatar.sourceDataUrl = avatarMod.svgStringToDataUrl(partyCfg.luomingBuiltInSvg);
      }
      if (member.avatar.sourceDataUrl && (!member.avatar.processedDataUrl || member.avatar.bitmapSize !== 80)) {
        try {
          member.avatar.processedDataUrl = await avatarMod.renderFromSourceUrl(
            member.avatar.sourceDataUrl,
            member.avatar
          );
          member.avatar.bitmapSize = 80;
        } catch (e) {
          console.warn("默认头像网点化失败:", e);
        }
      }
    }
  }

  function applyTheme(themeName) {
    const t = themeName === "surface" ? "surface" : "abyss";
    ui.theme = t;
    document.documentElement.setAttribute("data-theme", t);
    document.body.setAttribute("data-theme", t);
    if (state && state.meta) state.meta.theme = t;
  }

  async function createNewCampaign(opts = {}) {
    const startAt5F = !!opts.startAt5F;
    const mapEngine = window.FantaSandbox.modules.mapEngine;
    const partyCfg = window.FantaSandbox.config.party;

    const dungeon = mapEngine.generateFullDungeon(!startAt5F);
    const party = partyCfg.createDefaultParty();
    normalizePartyData(party);
    await ensureDefaultAvatars(party);

    const theme = startAt5F ? "abyss" : "surface";
    state = {
      version: "2.1.0",
      meta: {
        currentRound: 1,
        theme,
        savedAt: new Date().toISOString()
      },
      globalResources: {
        scrollExp: 0,
        scrollLevel: 1,
        forceCommandInfinite: !startAt5F,
        forceCommandCount: 3,
        forceCommandMax: 3,
        bossSearchProgress: 0,
        diaries: [],
        shards: []
      },
      party,
      dungeon
    };

    syncDerivedFields(state);

    ui.viewingFloor = dungeon.currentFloor;
    ui.selectedRoomId = dungeon.currentRoomId;
    ui.cameraMode = startAt5F ? "iso3d" : "single2d";
    ui.titleVisible = false;

    applyTheme(theme);
    saveToAutoSlot();
    if (window.FantaSandbox.modules.viewport3d) {
      window.FantaSandbox.modules.viewport3d.resetCamera(ui.cameraMode);
    }
    notify("new_campaign");
    return state;
  }

  function buildSlotSummary(st, customLabel) {
    const exp = st.globalResources?.scrollExp || 0;
    const lvInfo = computeScrollLevelInfo(exp);
    const fNum = st.dungeon?.currentFloor ?? 0;
    const fl = st.dungeon?.floors?.find((f) => f.floor === fNum);
    const rm = fl?.rooms?.find((r) => r.id === st.dungeon?.currentRoomId);
    return {
      label: customLabel || `${fNum === 0 ? "0F表界" : fNum + "F"} · ${rm ? rm.name : ""}`,
      savedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
      round: st.meta?.currentRound || 1,
      floor: fNum,
      scrollBadge: `Lv.${lvInfo.level} (${exp} EXP)`,
      partyCount: (st.party || []).length
    };
  }

  function saveToAutoSlot() {
    if (!state) return false;
    try {
      state.meta.savedAt = new Date().toISOString();
      const payload = {
        meta: buildSlotSummary(state, "自动存档"),
        state
      };
      localStorage.setItem(STORAGE_KEYS.AUTO, JSON.stringify(payload));
      return true;
    } catch (e) {
      console.warn("自动存档受限:", e);
      return false;
    }
  }

  function saveToManualSlot(slotIndex, customTitle) {
    if (!state || slotIndex < 1 || slotIndex > 3) return false;
    try {
      state.meta.savedAt = new Date().toISOString();
      const payload = {
        meta: buildSlotSummary(state, customTitle),
        state
      };
      localStorage.setItem(STORAGE_KEYS.SLOT_PREFIX + slotIndex, JSON.stringify(payload));
      notify("slot_saved");
      return true;
    } catch (e) {
      alert("存档写入失败，建议导出为本地 JSON 文件保存。");
      return false;
    }
  }

  function deleteManualSlot(slotIndex) {
    localStorage.removeItem(STORAGE_KEYS.SLOT_PREFIX + slotIndex);
    notify("slot_deleted");
  }

  function readSlotMetaList() {
    const list = [];
    try {
      const autoRaw = localStorage.getItem(STORAGE_KEYS.AUTO);
      list.push({
        key: "auto",
        title: "AUTO // 自动存档",
        isAuto: true,
        data: autoRaw ? JSON.parse(autoRaw) : null
      });
    } catch (e) {
      list.push({ key: "auto", title: "AUTO // 自动存档", isAuto: true, data: null });
    }

    for (let i = 1; i <= 3; i++) {
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.SLOT_PREFIX + i);
        list.push({
          key: String(i),
          slotIndex: i,
          title: `SLOT 0${i} // 手动存档 0${i}`,
          isAuto: false,
          data: raw ? JSON.parse(raw) : null
        });
      } catch (e) {
        list.push({ key: String(i), slotIndex: i, title: `SLOT 0${i}`, isAuto: false, data: null });
      }
    }
    return list;
  }

  function hasAnySave() {
    return readSlotMetaList().some((s) => s.data && s.data.state);
  }

  async function loadFromStateObject(loaded) {
    if (!loaded || !loaded.dungeon || !Array.isArray(loaded.dungeon.floors)) {
      throw new Error("存档缺少有效的 dungeon.floors 数据");
    }
    state = JSON.parse(JSON.stringify(loaded));
    delete state.logs;
    normalizePartyData(state.party);
    await ensureDefaultAvatars(state.party);
    syncDerivedFields(state);

    ui.viewingFloor = state.dungeon.currentFloor;
    ui.selectedRoomId = state.dungeon.currentRoomId;
    ui.cameraMode = state.dungeon.currentFloor === 0 ? "single2d" : "iso3d";
    ui.titleVisible = false;
    ui.saveModalOpen = false;

    applyTheme(state.meta?.theme || (state.dungeon.currentFloor === 0 ? "surface" : "abyss"));
    saveToAutoSlot();
    notify("loaded_save");
  }

  async function loadSlot(slotKey) {
    const raw =
      slotKey === "auto"
        ? localStorage.getItem(STORAGE_KEYS.AUTO)
        : localStorage.getItem(STORAGE_KEYS.SLOT_PREFIX + slotKey);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    await loadFromStateObject(parsed.state);
    return true;
  }

  function exportJsonFile() {
    if (!state) return;
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `书海迷踪_R${String(state.meta.currentRound).padStart(2, "0")}_${state.dungeon.currentFloor}F.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function getFloorObj(floorNum) {
    if (!state || !state.dungeon || !Array.isArray(state.dungeon.floors)) return null;
    return state.dungeon.floors.find((fl) => fl.floor === Number(floorNum)) || null;
  }

  function getCurrentFloorObj() {
    return getFloorObj(state?.dungeon?.currentFloor);
  }

  function getCurrentRoomObj() {
    const fl = getCurrentFloorObj();
    return fl ? fl.rooms.find((r) => r.id === state.dungeon.currentRoomId) || fl.rooms[0] : null;
  }

  function findRoomGlobally(roomId) {
    if (!state || !roomId) return null;
    for (const fl of state.dungeon.floors) {
      const rm = fl.rooms.find((r) => r.id === roomId);
      if (rm) return { floor: fl.floor, floorObj: fl, room: rm };
    }
    return null;
  }

  function getSelectedRoomContext() {
    return findRoomGlobally(ui.selectedRoomId) || findRoomGlobally(state?.dungeon?.currentRoomId);
  }

  function movePartyToRoom(floorNum, roomId, opts = {}) {
    if (!state) return;
    const targetFl = getFloorObj(floorNum);
    if (!targetFl) return;
    const targetRm = targetFl.rooms.find((r) => r.id === roomId);
    if (!targetRm) return;

    const prevFloor = state.dungeon.currentFloor;
    state.dungeon.currentFloor = Number(floorNum);
    state.dungeon.currentRoomId = roomId;
    targetRm.visited = true;
    targetRm.intelRevealed = true;

    if (prevFloor === 0 && floorNum >= 1) {
      state.globalResources.forceCommandInfinite = false;
      applyTheme("abyss");
      ui.cameraMode = "iso3d";
    } else if (Number(floorNum) === 0) {
      applyTheme("surface");
    }

    if (opts.advanceRound) {
      state.meta.currentRound = (state.meta.currentRound || 1) + 1;
    }

    ui.viewingFloor = Number(floorNum);
    ui.selectedRoomId = roomId;

    saveToAutoSlot();
    notify("party_moved");
  }

  function commitMutation(mutatorFn, reason = "mutated") {
    if (!state) return;
    mutatorFn(state);
    syncDerivedFields(state);
    saveToAutoSlot();
    notify(reason);
  }

  return {
    getState: () => state,
    getUi: () => ui,
    subscribe,
    notify,
    computeScrollLevelInfo,
    applyTheme,
    createNewCampaign,
    saveToAutoSlot,
    saveToManualSlot,
    deleteManualSlot,
    readSlotMetaList,
    hasAnySave,
    loadSlot,
    loadFromStateObject,
    exportJsonFile,
    getFloorObj,
    getCurrentFloorObj,
    getCurrentRoomObj,
    findRoomGlobally,
    getSelectedRoomContext,
    movePartyToRoom,
    commitMutation
  };
})();
