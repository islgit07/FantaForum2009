/**
 * 【中央主视口引擎 v2.1】
 * 1. 动态包围盒紧凑包裹楼层板 (.floor-slab) + 放大房间方块，彻底消除空旷边角留白；
 * 2. 一键导出发帖图 PNG 时，上半幅绘制当前层全知/迷雾节点地图，下半幅一并绘出小队完整状态阵列（含网点头像、HP/SAN、装备与简要 Buff 角标）！
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.modules.viewport3d = (function () {
  // 放大房间方块尺寸，让文字与标签饱满清晰
  const CELL_W = 134;
  const CELL_H = 84;
  const GAP_X = 28;
  const GAP_Y = 24;
  const PAD_X = 24;
  const PAD_Y = 42;
  const PAD_BOTTOM = 22;

  const FLOOR_Z_MAP = {
    6: 245,
    5: 142,
    4: 40,
    3: -62,
    2: -164,
    1: -266,
    0: -368
  };

  const cam = {
    pitch: 55,
    yaw: -26,
    zoom: 0.68,
    panX: 0,
    panY: 4
  };

  let isDragging = false;
  let dragMode = "rotate";
  let lastMouse = { x: 0, y: 0 };
  let rafPending = false;

  /**
   * 计算某层当前所有房间的真实紧凑包围盒（兼容任意新旧存档坐标）
   */
  function getFloorTightBounds(fl) {
    const rooms = fl?.rooms || [];
    if (!rooms.length) {
      return { minGx: 0, minGy: 0, spanCols: 1, spanRows: 1 };
    }
    const minGx = Math.min(...rooms.map((r) => r.gx));
    const maxGx = Math.max(...rooms.map((r) => r.gx));
    const minGy = Math.min(...rooms.map((r) => r.gy));
    const maxGy = Math.max(...rooms.map((r) => r.gy));
    return {
      minGx,
      minGy,
      spanCols: Math.max(1, maxGx - minGx + 1),
      spanRows: Math.max(1, maxGy - minGy + 1)
    };
  }

  function applyCameraTransform() {
    const store = window.FantaSandbox.modules.store;
    const ui = store.getUi();
    const rig = document.getElementById("camera-rig");
    if (!rig) return;

    if (ui.cameraMode === "single2d") {
      rig.style.transform = `translate3d(${cam.panX}px, ${cam.panY}px, 0px) scale(${cam.zoom}) rotateX(0deg) rotateZ(0deg)`;
    } else {
      rig.style.transform = `translate3d(${cam.panX}px, ${cam.panY}px, 0px) scale(${cam.zoom}) rotateX(${cam.pitch}deg) rotateZ(${cam.yaw}deg)`;
    }

    const pitchEl = document.getElementById("hud-val-pitch");
    const yawEl = document.getElementById("hud-val-yaw");
    if (pitchEl) pitchEl.textContent = ui.cameraMode === "single2d" ? "00°(2D)" : `${Math.round(cam.pitch)}°`;
    if (yawEl) yawEl.textContent = ui.cameraMode === "single2d" ? "00°" : `${Math.round(cam.yaw)}°`;

    scheduleCrossLinksUpdate();
  }

  function computeAutoZoom(is2d = false) {
    const wrap = document.getElementById("viewport-canvas-wrap");
    const store = window.FantaSandbox.modules.store;
    const pw = wrap ? wrap.clientWidth : 760;
    const ph = wrap ? wrap.clientHeight : 520;

    if (is2d) {
      const fl = store.getFloorObj(store.getUi().viewingFloor) || store.getCurrentFloorObj();
      const b = getFloorTightBounds(fl);
      const slabW = Math.max(300, PAD_X * 2 + b.spanCols * CELL_W + (b.spanCols - 1) * GAP_X);
      const slabH = PAD_Y + PAD_BOTTOM + b.spanRows * CELL_H + (b.spanRows - 1) * GAP_Y;
      const zx = (pw - 64) / slabW;
      const zy = (ph - 88) / slabH;
      return Math.max(0.55, Math.min(1.28, Math.min(zx, zy)));
    }
    return Math.max(0.42, Math.min(0.84, Math.min((pw - 40) / 780, (ph - 40) / 680)));
  }

  function resetCamera(mode) {
    const store = window.FantaSandbox.modules.store;
    const ui = store.getUi();
    if (mode) ui.cameraMode = mode;
    if (ui.cameraMode === "single2d") {
      cam.panX = 0;
      cam.panY = -4;
      cam.zoom = computeAutoZoom(true);
    } else {
      cam.pitch = 55;
      cam.yaw = -26;
      cam.zoom = computeAutoZoom(false);
      cam.panX = 0;
      cam.panY = 4;
    }
    store.notify("camera_changed");
  }

  function isRoomRevealedInView(room, floorObj, viewMode) {
    if (viewMode === "gm") return true;
    if (room.visited || room.intelRevealed) return true;
    if (room.role === "entry" || room.role === "guide_desk") return true;
    if (floorObj.anchored && (room.role === "stairs_down" || room.role === "exit")) return true;
    return false;
  }

  function isCorridorVisibleInView(corridor, floorObj, viewMode) {
    if (viewMode === "gm") return true;
    if (floorObj.anchored) return true;
    const rA = floorObj.rooms.find((r) => r.id === corridor.from);
    const rB = floorObj.rooms.find((r) => r.id === corridor.to);
    return (rA && (rA.visited || rA.intelRevealed)) || (rB && (rB.visited || rB.intelRevealed));
  }

  function renderStage() {
    const store = window.FantaSandbox.modules.store;
    const mapEng = window.FantaSandbox.modules.mapEngine;
    const state = store.getState();
    const ui = store.getUi();
    const rig = document.getElementById("camera-rig");
    if (!state || !rig) return;

    rig.innerHTML = "";

    const floorsToRender = state.dungeon.floors.filter((fl) => {
      if (ui.cameraMode === "single2d") {
        return fl.floor === ui.viewingFloor;
      }
      if (fl.floor === 0 && ui.viewingFloor !== 0 && state.dungeon.currentFloor !== 0) {
        return false;
      }
      return true;
    });

    const activeFl = store.getFloorObj(ui.viewingFloor) || store.getCurrentFloorObj();
    const stepEl = document.getElementById("hud-val-guide-dist");
    if (activeFl && stepEl) {
      const guideRm = activeFl.rooms.find((r) => r.role === "guide_desk");
      const fromId =
        activeFl.floor === state.dungeon.currentFloor
          ? state.dungeon.currentRoomId
          : activeFl.rooms[0]?.id;
      if (guideRm && fromId) {
        const d = mapEng.bfsDistance(activeFl.rooms, activeFl.corridors, fromId, guideRm.id, true);
        stepEl.textContent = Number.isFinite(d) ? `${d} 步` : "—";
      } else {
        stepEl.textContent = "固定";
      }
    }

    floorsToRender.forEach((fl) => {
      const bounds = getFloorTightBounds(fl);
      const gridContentW = bounds.spanCols * CELL_W + (bounds.spanCols - 1) * GAP_X;
      const gridContentH = bounds.spanRows * CELL_H + (bounds.spanRows - 1) * GAP_Y;
      const slabW = Math.max(296, PAD_X * 2 + gridContentW);
      const slabH = PAD_Y + PAD_BOTTOM + gridContentH;
      const offsetX = Math.round((slabW - gridContentW) / 2);
      const zPos = ui.cameraMode === "single2d" ? 0 : (FLOOR_Z_MAP[fl.floor] || 0);

      const slab = document.createElement("div");
      slab.className = "floor-slab";
      if (fl.floor === ui.viewingFloor) slab.classList.add("is-active-floor");

      slab.style.width = `${slabW}px`;
      slab.style.height = `${slabH}px`;
      slab.style.transform = `translate3d(${-slabW / 2}px, ${-slabH / 2}px, ${zPos}px)`;

      // 1. 地板水印字
      const wm = document.createElement("div");
      wm.className = "slab-bg-watermark";
      wm.textContent = fl.floor === 0 ? "0F" : `${fl.floor}F`;
      slab.appendChild(wm);

      // 2. 左上角精简铭牌（去除重复的 [4F] 前缀）
      const plate = document.createElement("div");
      plate.className = "slab-header-plate";
      const anchorBadge = fl.fixedLayout
        ? `<span class="slab-anchor-tag anchored">固定</span>`
        : fl.anchored
          ? `<span class="slab-anchor-tag anchored">⚓已锚定</span>`
          : `<span class="slab-anchor-tag unstable">🌀游移</span>`;
      plate.innerHTML = `<span>${fl.name}</span> ${anchorBadge}`;
      plate.addEventListener("click", (e) => {
        e.stopPropagation();
        ui.viewingFloor = fl.floor;
        if (!fl.rooms.some((r) => r.id === ui.selectedRoomId)) {
          ui.selectedRoomId = fl.rooms[0]?.id || null;
        }
        store.notify("floor_selected");
      });
      slab.appendChild(plate);

      const cellRect = (gx, gy) => ({
        x: offsetX + (gx - bounds.minGx) * (CELL_W + GAP_X),
        y: PAD_Y + (gy - bounds.minGy) * (CELL_H + GAP_Y)
      });

      // 3. 共面正交走廊
      fl.corridors.forEach((cor) => {
        if (!isCorridorVisibleInView(cor, fl, ui.viewMode)) return;
        if (ui.viewMode === "player_fog" && cor.state === "wall") return;

        const r1 = fl.rooms.find((r) => r.id === cor.from);
        const r2 = fl.rooms.find((r) => r.id === cor.to);
        if (!r1 || !r2) return;
        if (Math.abs(r1.gx - r2.gx) + Math.abs(r1.gy - r2.gy) !== 1) return;

        const p1 = cellRect(r1.gx, r1.gy);
        const p2 = cellRect(r2.gx, r2.gy);
        const seg = document.createElement("div");
        seg.className = `slab-corridor state-${cor.state}`;

        if (r1.gy === r2.gy) {
          const leftX = Math.min(p1.x, p2.x) + CELL_W;
          const midY = p1.y + CELL_H / 2 - 5;
          seg.style.left = `${leftX}px`;
          seg.style.top = `${midY}px`;
          seg.style.width = `${GAP_X}px`;
          seg.style.height = `10px`;
        } else {
          const topY = Math.min(p1.y, p2.y) + CELL_H;
          const midX = p1.x + CELL_W / 2 - 5;
          seg.style.left = `${midX}px`;
          seg.style.top = `${topY}px`;
          seg.style.width = `10px`;
          seg.style.height = `${GAP_Y}px`;
        }

        if (cor.state === "locked") {
          seg.innerHTML = `<span class="lock-badge">🔒锁</span>`;
        }

        if (ui.viewMode === "gm") {
          seg.title = "点击切换：直通 / 上锁 / 死墙";
          seg.addEventListener("click", (e) => {
            e.stopPropagation();
            const order = ["open", "locked", "wall"];
            cor.state = order[(order.indexOf(cor.state) + 1) % order.length];
            store.commitMutation(() => {}, "改门况");
          });
        }

        slab.appendChild(seg);
      });

      // 4. 共面房间方块
      fl.rooms.forEach((rm) => {
        const pos = cellRect(rm.gx, rm.gy);
        const revealed = isRoomRevealedInView(rm, fl, ui.viewMode);
        const isPartyHere =
          state.dungeon.currentFloor === fl.floor && state.dungeon.currentRoomId === rm.id;
        const isSelected = ui.selectedRoomId === rm.id;

        const tile = document.createElement("div");
        tile.className = `room-tile role-${rm.role}`;
        if (!revealed) tile.classList.add("is-fog");
        if (isPartyHere) tile.classList.add("is-party-here");
        if (isSelected) tile.classList.add("is-selected");

        tile.style.left = `${pos.x}px`;
        tile.style.top = `${pos.y}px`;
        tile.style.width = `${CELL_W}px`;
        tile.style.height = `${CELL_H}px`;
        tile.dataset.roomId = rm.id;

        const pin = document.createElement("span");
        pin.className = "room-center-pin";
        pin.dataset.pinRoomId = rm.id;
        pin.style.cssText = "position:absolute;left:50%;top:50%;width:1px;height:1px;pointer-events:none;";
        tile.appendChild(pin);

        if (!revealed) {
          tile.innerHTML += `
            <div class="room-tile-top"><span>${rm.id}</span></div>
            <div class="room-tile-name">[ ? ]</div>
            <div class="room-tile-tags"><span class="mini-tag">未知</span></div>
          `;
        } else {
          const tags = [];
          if (isPartyHere) tags.push(`<span class="mini-tag">★小队</span>`);
          if (rm.role === "guide_desk") tags.push(`<span class="mini-tag">⚓导览</span>`);
          if (rm.role === "stairs_down") tags.push(`<span class="mini-tag">▼下楼</span>`);
          if (rm.role === "exit") tags.push(`<span class="mini-tag">🚪出口</span>`);
          if (rm.role === "chatroom" && !rm.puzzleSolved) tags.push(`<span class="mini-tag">📠求助</span>`);
          if (rm.monster && !rm.monster.defeated) {
            const mCfg = window.FantaSandbox.config.monsters[rm.monster.monsterId];
            const mTag = rm.monster.monsterId === "npc_librarian"
              ? "👁管理员"
              : mCfg?.isGenericPool
                ? "⚔怪"
                : "⚠原体";
            tags.push(`<span class="mini-tag">${mTag}</span>`);
          }
          const unpickedCount = (rm.lootSlots || []).filter((s) => s && s.itemId && s.itemId !== "none" && !s.picked).length;
          if (unpickedCount > 0 && (ui.viewMode === "gm" || rm.visited)) {
            tags.push(`<span class="mini-tag">🎁×${unpickedCount}</span>`);
          }

          tile.innerHTML += `
            <div class="room-tile-top"><span>${rm.id}</span></div>
            <div class="room-tile-name">${rm.name}</div>
            <div class="room-tile-tags">${tags.slice(0, 3).join("")}</div>
          `;
        }

        tile.addEventListener("mouseenter", () => {
          ui.hoveredRoomId = rm.id;
          scheduleCrossLinksUpdate();
        });
        tile.addEventListener("mouseleave", () => {
          if (ui.hoveredRoomId === rm.id) {
            ui.hoveredRoomId = null;
            scheduleCrossLinksUpdate();
          }
        });
        tile.addEventListener("click", (e) => {
          e.stopPropagation();
          ui.viewingFloor = fl.floor;
          ui.selectedRoomId = rm.id;
          store.notify("room_selected");
        });
        tile.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          ui.viewingFloor = fl.floor;
          ui.cameraMode = ui.cameraMode === "iso3d" ? "single2d" : "iso3d";
          resetCamera(ui.cameraMode);
        });

        slab.appendChild(tile);
      });

      rig.appendChild(slab);
    });

    applyCameraTransform();
    renderFloorTabs();
  }

  function scheduleCrossLinksUpdate() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      drawCrossFloorStraightLines();
    });
  }

  function drawCrossFloorStraightLines() {
    const store = window.FantaSandbox.modules.store;
    const state = store.getState();
    const ui = store.getUi();
    const svg = document.getElementById("cross-links-overlay");
    const wrap = document.getElementById("viewport-canvas-wrap");
    if (!state || !svg || !wrap) return;

    svg.innerHTML = "";
    if (ui.cameraMode === "single2d") return;

    const wrapRect = wrap.getBoundingClientRect();
    const focusRoomId = ui.hoveredRoomId || ui.selectedRoomId;

    const getPinScreenPos = (roomId) => {
      const pin = document.querySelector(`.room-center-pin[data-pin-room-id="${roomId}"]`);
      if (!pin) return null;
      const r = pin.getBoundingClientRect();
      if (r.width === 0 && r.height === 0 && r.left === 0 && r.top === 0) return null;
      return {
        x: r.left - wrapRect.left,
        y: r.top - wrapRect.top
      };
    };

    const highlightedLabels = [];

    (state.dungeon.crossFloorLinks || []).forEach((lk) => {
      if (ui.viewMode === "player_fog" && !lk.discovered) return;

      const p1 = getPinScreenPos(lk.fromRoomId);
      const p2 = getPinScreenPos(lk.toRoomId);
      if (!p1 || !p2) return;

      const isEndpointActive =
        focusRoomId && (lk.fromRoomId === focusRoomId || lk.toRoomId === focusRoomId);

      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", p1.x.toFixed(1));
      line.setAttribute("y1", p1.y.toFixed(1));
      line.setAttribute("x2", p2.x.toFixed(1));
      line.setAttribute("y2", p2.y.toFixed(1));
      line.setAttribute(
        "class",
        `cross-link-line type-${lk.type || "stairs"} ${lk.type === "elevator" ? "is-elevator-shaft" : ""} ${isEndpointActive ? "is-highlighted" : ""}`
      );
      svg.appendChild(line);

      if (isEndpointActive) {
        for (const pt of [p1, p2]) {
          const dot = document.createElementNS("http://www.w3.org/2000/svg", "rect");
          dot.setAttribute("x", (pt.x - 4).toFixed(1));
          dot.setAttribute("y", (pt.y - 4).toFixed(1));
          dot.setAttribute("width", "8");
          dot.setAttribute("height", "8");
          dot.setAttribute("fill", "var(--accent-danger)");
          dot.setAttribute("stroke", "var(--fg-primary)");
          svg.appendChild(dot);
        }
        highlightedLabels.push({
          x: (p1.x + p2.x) / 2,
          y: (p1.y + p2.y) / 2,
          text: lk.label
        });
      }
    });

    highlightedLabels.forEach((lbl) => {
      const w = Math.max(110, lbl.text.length * 11 + 16);
      const h = 20;
      const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      bg.setAttribute("x", (lbl.x - w / 2).toFixed(1));
      bg.setAttribute("y", (lbl.y - h / 2).toFixed(1));
      bg.setAttribute("width", String(w));
      bg.setAttribute("height", String(h));
      bg.setAttribute("class", "cross-link-label-bg");
      svg.appendChild(bg);

      const txt = document.createElementNS("http://www.w3.org/2000/svg", "text");
      txt.setAttribute("x", lbl.x.toFixed(1));
      txt.setAttribute("y", (lbl.y + 4).toFixed(1));
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("class", "cross-link-label");
      txt.textContent = lbl.text;
      svg.appendChild(txt);
    });
  }

  function renderFloorTabs() {
    const store = window.FantaSandbox.modules.store;
    const state = store.getState();
    const ui = store.getUi();
    const box = document.getElementById("hud-floor-tabs");
    if (!state || !box) return;

    const order = [6, 5, 4, 3, 2, 1, 0];
    box.innerHTML = order
      .map((f) => {
        const isCur = state.dungeon.currentFloor === f;
        const isView = ui.viewingFloor === f;
        const label = f === 0 ? "0F表界" : `${f}F`;
        return `<button class="y2k-btn ${isView ? "active-toggle" : ""}" data-floor-tab="${f}">
          ${isCur ? "★" : ""}${label}
        </button>`;
      })
      .join("");

    box.querySelectorAll("[data-floor-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = Number(btn.dataset.floorTab);
        ui.viewingFloor = f;
        const flObj = store.getFloorObj(f);
        if (flObj && !flObj.rooms.some((r) => r.id === ui.selectedRoomId)) {
          ui.selectedRoomId = flObj.rooms[0]?.id || null;
        }
        if (ui.cameraMode === "single2d") {
          cam.zoom = computeAutoZoom(true);
        }
        store.notify("floor_tab_switched");
      });
    });
  }

  /**
   * 📸 一键导出发帖大图 PNG：上半部为紧凑节点地图，下半部一并绘出小队完整卡片阵列（含网点头像、HP/SAN、装备与简要 Buff 角标）
   */
  async function exportCurrentFloorMapPng() {
    const store = window.FantaSandbox.modules.store;
    const rulesCfg = window.FantaSandbox.config.rules;
    const avatarMod = window.FantaSandbox.modules.avatarHalftone;
    const state = store.getState();
    const ui = store.getUi();
    if (!state) return;

    const fl = store.getFloorObj(ui.viewingFloor) || store.getCurrentFloorObj();
    if (!fl) return;

    const party = state.party || [];
    // 预加载小队所有二值网点头像图片
    const loadedAvatars = await Promise.all(
      party.map(async (m) => {
        if (!m.avatar?.processedDataUrl) return null;
        try {
          return await avatarMod.loadImage(m.avatar.processedDataUrl);
        } catch (e) {
          return null;
        }
      })
    );

    const isDark = ui.theme === "abyss";
    const C = isDark
      ? {
          bg: "#07090E",
          grid: "rgba(232,238,250,0.08)",
          panel: "#0E1420",
          cardBg: "#131C2E",
          slotBg: "#0B101B",
          fg: "#F2F5FC",
          muted: "#8494B0",
          primary: "#165DFF",
          danger: "#EB4025",
          amber: "#D97706",
          fog: "#0B101A",
          visited: "#162238"
        }
      : {
          bg: "#EFE8D8",
          grid: "rgba(58,38,24,0.10)",
          panel: "#FAF5EA",
          cardBg: "#FFFDF8",
          slotBg: "#F1E8D6",
          fg: "#241811",
          muted: "#7D6552",
          primary: "#1D6B5E",
          danger: "#B23324",
          amber: "#B86B1B",
          fog: "#DFD3BC",
          visited: "#FFFDF8"
        };

    const W = 1360;
    const bounds = getFloorTightBounds(fl);

    // 根据本层实际跨度放大房间卡片尺寸
    const cw = bounds.spanCols <= 3 ? 210 : bounds.spanCols === 4 ? 196 : 172;
    const ch = bounds.spanRows <= 2 ? 118 : 106;
    const gxGap = 44;
    const gyGap = 36;
    const totalGridW = bounds.spanCols * cw + (bounds.spanCols - 1) * gxGap;
    const totalGridH = bounds.spanRows * ch + (bounds.spanRows - 1) * gyGap;

    const headerH = 88;
    const mapSectionH = Math.max(360, totalGridH + 92);

    // 小队区域高度自适应（每行最多 4 人）
    const colsPerRow = Math.min(4, Math.max(1, party.length));
    const partyRows = Math.max(1, Math.ceil(party.length / 4));
    const pCardH = 152;
    const pGap = 14;
    const partyHeaderH = 38;
    const partySectionH = partyHeaderH + 16 + partyRows * pCardH + (partyRows - 1) * pGap + 22;

    const H = headerH + mapSectionH + partySectionH;

    const cvs = document.createElement("canvas");
    cvs.width = W;
    cvs.height = H;
    const ctx = cvs.getContext("2d");

    // 1. 全局背景与标尺细格
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 32) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y < H; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // 2. 顶部主标题栏
    ctx.fillStyle = C.primary;
    ctx.fillRect(32, 22, W - 64, 52);
    ctx.strokeStyle = C.fg;
    ctx.lineWidth = 2;
    ctx.strokeRect(32, 22, W - 64, 52);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 22px Consolas, 'Microsoft YaHei UI', sans-serif";
    ctx.fillText(
      `怪啖论坛 · 「书海迷踪」 // R${String(state.meta.currentRound).padStart(2, "0")} · ${fl.name}`,
      50,
      56
    );
    ctx.font = "bold 14px Consolas, 'Microsoft YaHei UI', monospace";
    const anchorTxt = fl.fixedLayout ? "[固定区域]" : fl.anchored ? "[⚓空间已锚定]" : `[🌀游移态]`;
    const rightMeta = `${anchorTxt}  读书卷 Lv.${state.globalResources.scrollLevel} (${state.globalResources.scrollExp} EXP)  强制指令:${state.globalResources.forceCommandInfinite ? "∞" : state.globalResources.forceCommandCount}`;
    ctx.textAlign = "right";
    ctx.fillText(rightMeta, W - 50, 55);
    ctx.textAlign = "left";

    // 3. 上半幅：紧凑节点地图框
    const slabPadX = 36;
    const slabPadY = 28;
    const slabBoxW = totalGridW + slabPadX * 2;
    const slabBoxH = totalGridH + slabPadY * 2;
    const slabBoxX = Math.round((W - slabBoxW) / 2);
    const slabBoxY = headerH + Math.round((mapSectionH - slabBoxH) / 2) - 6;

    ctx.fillStyle = C.panel;
    ctx.fillRect(slabBoxX + 6, slabBoxY + 6, slabBoxW, slabBoxH);
    ctx.fillStyle = isDark ? "#0D1320" : "#F6EFE0";
    ctx.fillRect(slabBoxX, slabBoxY, slabBoxW, slabBoxH);
    ctx.strokeStyle = C.fg;
    ctx.lineWidth = 2;
    ctx.strokeRect(slabBoxX, slabBoxY, slabBoxW, slabBoxH);

    const startX = slabBoxX + slabPadX;
    const startY = slabBoxY + slabPadY;
    const rectOf = (gx, gy) => ({
      x: startX + (gx - bounds.minGx) * (cw + gxGap),
      y: startY + (gy - bounds.minGy) * (ch + gyGap)
    });

    // 绘制走廊
    fl.corridors.forEach((cor) => {
      if (!isCorridorVisibleInView(cor, fl, ui.viewMode)) return;
      if (ui.viewMode === "player_fog" && cor.state === "wall") return;
      const r1 = fl.rooms.find((r) => r.id === cor.from);
      const r2 = fl.rooms.find((r) => r.id === cor.to);
      if (!r1 || !r2) return;
      const p1 = rectOf(r1.gx, r1.gy);
      const p2 = rectOf(r2.gx, r2.gy);

      ctx.save();
      const mx1 = p1.x + cw / 2;
      const my1 = p1.y + ch / 2;
      const mx2 = p2.x + cw / 2;
      const my2 = p2.y + ch / 2;

      if (cor.state === "open") {
        ctx.strokeStyle = C.primary;
        ctx.lineWidth = 9;
      } else if (cor.state === "locked") {
        ctx.strokeStyle = C.danger;
        ctx.lineWidth = 9;
        ctx.setLineDash([9, 6]);
      } else {
        ctx.strokeStyle = C.muted;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 6]);
      }
      ctx.beginPath();
      ctx.moveTo(mx1, my1);
      ctx.lineTo(mx2, my2);
      ctx.stroke();

      if (cor.state === "locked") {
        ctx.setLineDash([]);
        const lx = (mx1 + mx2) / 2;
        const ly = (my1 + my2) / 2;
        ctx.fillStyle = C.danger;
        ctx.fillRect(lx - 18, ly - 10, 36, 20);
        ctx.strokeStyle = C.fg;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(lx - 18, ly - 10, 36, 20);
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "bold 11px 'Microsoft YaHei UI', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("上锁", lx, ly + 4);
        ctx.textAlign = "left";
      }
      ctx.restore();
    });

    // 绘制房间卡片
    fl.rooms.forEach((rm) => {
      const p = rectOf(rm.gx, rm.gy);
      const rev = isRoomRevealedInView(rm, fl, ui.viewMode);
      const isHere = state.dungeon.currentFloor === fl.floor && state.dungeon.currentRoomId === rm.id;

      ctx.fillStyle = isDark ? C.primary : C.muted;
      ctx.fillRect(p.x + 5, p.y + 5, cw, ch);

      ctx.fillStyle = isHere ? C.danger : rev ? C.visited : C.fog;
      ctx.fillRect(p.x, p.y, cw, ch);
      ctx.strokeStyle = C.fg;
      ctx.lineWidth = isHere ? 3 : 2;
      ctx.strokeRect(p.x, p.y, cw, ch);

      ctx.fillStyle = isHere ? "#FFFFFF" : C.muted;
      ctx.font = "bold 12px Consolas, monospace";
      ctx.fillText(rm.id, p.x + 12, p.y + 21);

      ctx.fillStyle = isHere ? "#FFFFFF" : C.fg;
      if (!rev) {
        ctx.font = "bold 28px Consolas, monospace";
        ctx.textAlign = "center";
        ctx.fillText("[ ? ]", p.x + cw / 2, p.y + ch / 2 + 10);
        ctx.textAlign = "left";
      } else {
        ctx.font = "bold 17px 'Microsoft YaHei UI', sans-serif";
        ctx.fillText(rm.name.slice(0, 10), p.x + 12, p.y + 52);
        if (rm.name.length > 10) {
          ctx.fillText(rm.name.slice(10, 20), p.x + 12, p.y + 74);
        }

        const tags = [];
        if (isHere) tags.push("★当前所在");
        else if (rm.role === "guide_desk") tags.push("⚓索书导览台");
        else if (rm.role === "stairs_down") tags.push("▼下楼楼梯");
        else if (rm.role === "exit") tags.push("🚪现实出口");
        else if (rm.role === "chatroom" && !rm.puzzleSolved) tags.push("📠聊天室求助");
        if (rm.monster && !rm.monster.defeated && ui.viewMode === "gm") {
          tags.push("⚔异常驻留");
        }

        if (tags.length) {
          ctx.font = "bold 12.5px 'Microsoft YaHei UI', sans-serif";
          ctx.fillStyle = isHere ? "#FFFFFF" : C.primary;
          ctx.fillText(tags.join(" · "), p.x + 12, p.y + ch - 13);
        }
      }
    });

    // 4. 下半幅：小队前后排完整状态栏
    const dockTopY = headerH + mapSectionH;
    ctx.fillStyle = C.panel;
    ctx.fillRect(32, dockTopY, W - 64, partySectionH - 18);
    ctx.strokeStyle = C.fg;
    ctx.lineWidth = 2;
    ctx.strokeRect(32, dockTopY, W - 64, partySectionH - 18);

    // 小队栏顶条
    ctx.fillStyle = isDark ? "#182238" : "#3A281C";
    ctx.fillRect(32, dockTopY, W - 64, partyHeaderH);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 15px Consolas, 'Microsoft YaHei UI', sans-serif";
    ctx.fillText("👥 小队实时队列与持有物（左 1号位 ──▶ 右 末号位）", 48, dockTopY + 24);
    ctx.font = "12.5px Consolas, 'Microsoft YaHei UI', sans-serif";
    ctx.textAlign = "right";
    ctx.fillText("实线=直通 ｜ 红虚线=上锁 ｜ 状态效果明细见主楼简报", W - 48, dockTopY + 24);
    ctx.textAlign = "left";

    const innerPadX = 48;
    const availW = W - innerPadX * 2;
    const cardW = Math.floor((availW - (colsPerRow - 1) * pGap) / Math.max(colsPerRow, 3));

    party.forEach((m, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const cx = innerPadX + col * (cardW + pGap);
      const cy = dockTopY + partyHeaderH + 14 + row * (pCardH + pGap);

      // 角色卡片外框
      ctx.fillStyle = m.hp <= 0 ? (isDark ? "#321216" : "#FADBD8") : C.cardBg;
      ctx.fillRect(cx, cy, cardW, pCardH);
      ctx.strokeStyle = m.hp <= 0 ? C.danger : m.isCompanion ? C.primary : C.fg;
      ctx.lineWidth = 2;
      ctx.strokeRect(cx, cy, cardW, pCardH);

      // 左侧网点头像 + 站位标签
      const avX = cx + 12;
      const avY = cy + 14;
      const avSize = 80; // 严格 1:1 匹配 80×80 二值化固态位图，零非整数缩放摩尔纹
      ctx.fillStyle = "#EEF2F8";
      ctx.fillRect(avX, avY, avSize, avSize);
      const imgObj = loadedAvatars[idx];
      if (imgObj) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(imgObj, avX, avY, avSize, avSize);
        ctx.restore();
      }
      ctx.strokeStyle = C.fg;
      ctx.lineWidth = 2;
      ctx.strokeRect(avX, avY, avSize, avSize);

      // 站位号底条（精简为“1号位”“2号位”）
      ctx.fillStyle = idx === 0 && party.length > 1 ? C.danger : idx === party.length - 1 ? C.primary : C.fg;
      ctx.fillRect(avX, avY + avSize + 10, avSize, 26);
      ctx.fillStyle = idx === 0 || idx === party.length - 1 ? "#FFFFFF" : C.bg;
      ctx.font = "bold 13px 'Microsoft YaHei UI', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${idx + 1}号位`, avX + avSize / 2, avY + avSize + 28);
      ctx.textAlign = "left";

      // 右侧属性列
      const rx = avX + avSize + 14;
      const rw = cardW - (avSize + 36);

      // 第 1 行：姓名 + 序章专精
      const dispName = (m.name || "").trim() || `未命名(${idx + 1}号)`;
      ctx.fillStyle = C.fg;
      ctx.font = "bold 16px 'Microsoft YaHei UI', sans-serif";
      ctx.fillText(dispName.slice(0, 7), rx, cy + 28);

      const pBuffObj = rulesCfg.prologueBuffs.find((b) => b.id === m.prologueBuff);
      if (pBuffObj && pBuffObj.id !== "none") {
        ctx.font = "bold 11.5px 'Microsoft YaHei UI', sans-serif";
        ctx.fillStyle = C.muted;
        ctx.textAlign = "right";
        ctx.fillText(`[${pBuffObj.label}]`, cx + cardW - 10, cy + 27);
        ctx.textAlign = "left";
      }

      // 第 2 行：HP & SAN
      if (m.hp <= 0) {
        ctx.fillStyle = C.danger;
        ctx.fillRect(rx, cy + 37, rw, 22);
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "bold 12px 'Microsoft YaHei UI', sans-serif";
        ctx.fillText(`⚠濒死 豁免 成${m.deathSaves?.success || 0}/败${m.deathSaves?.fail || 0}`, rx + 6, cy + 53);
      } else {
        ctx.fillStyle = C.fg;
        ctx.font = "bold 13.5px Consolas, 'Microsoft YaHei UI', sans-serif";
        ctx.fillText(`HP ${m.hp}/${m.maxHp}`, rx, cy + 53);

        const sanText = m.san <= 0 ? `SAN 0/${m.maxSan} ⚠错乱` : `SAN ${m.san}/${m.maxSan}`;
        ctx.fillStyle = m.san <= 0 ? C.danger : C.primary;
        ctx.textAlign = "right";
        ctx.fillText(sanText, cx + cardW - 10, cy + 53);
        ctx.textAlign = "left";
      }

      // 第 3 行：实时 Buff 简要标记行
      const activeBuffs = Array.isArray(m.buffs) ? m.buffs : [];
      ctx.font = "bold 11.5px 'Microsoft YaHei UI', sans-serif";
      if (activeBuffs.length === 0) {
        ctx.fillStyle = C.muted;
        ctx.fillText("状态：正常", rx, cy + 77);
      } else {
        let bx = rx;
        activeBuffs.slice(0, 3).forEach((bf) => {
          const txt = bf.label.slice(0, 6);
          const tw = ctx.measureText(txt).width + 10;
          if (bx + tw <= cx + cardW - 8) {
            ctx.fillStyle = bf.kind === "debuff" ? C.danger : bf.kind === "buff" ? C.primary : C.amber;
            ctx.fillRect(bx, cy + 63, tw, 19);
            ctx.fillStyle = "#FFFFFF";
            ctx.fillText(txt, bx + 5, cy + 77);
            bx += tw + 5;
          }
        });
      }

      // 第 4~5 行：3 个装备槽胶囊
      const slotGap = 5;
      const slotW = Math.floor((rw - slotGap * 2) / 3);
      const slotY = cy + 92;
      const slotH = 44;

      [0, 1, 2].forEach((sIdx) => {
        const sx = rx + sIdx * (slotW + slotGap);
        const itemId = m.equipments ? m.equipments[sIdx] : null;
        const item = itemId ? rulesCfg.items[itemId] : null;

        ctx.fillStyle = item
          ? item.isKey
            ? C.amber
            : item.lockedSlot
              ? C.fg
              : C.slotBg
          : C.slotBg;
        ctx.fillRect(sx, slotY, slotW, slotH);
        ctx.strokeStyle = C.fg;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(sx, slotY, slotW, slotH);

        ctx.textAlign = "center";
        if (!item) {
          ctx.fillStyle = C.muted;
          ctx.font = "11px 'Microsoft YaHei UI', sans-serif";
          ctx.fillText("空", sx + slotW / 2, slotY + 26);
        } else {
          ctx.fillStyle = item.isKey ? "#FFFFFF" : item.lockedSlot ? C.bg : C.fg;
          ctx.font = "bold 11px 'Microsoft YaHei UI', sans-serif";
          const sName = item.shortName || item.name;
          if (sName.length <= 4) {
            ctx.fillText(sName, sx + slotW / 2, slotY + 26);
          } else {
            ctx.fillText(sName.slice(0, 4), sx + slotW / 2, slotY + 18);
            ctx.fillText(sName.slice(4, 8), sx + slotW / 2, slotY + 34);
          }
        }
        ctx.textAlign = "left";
      });
    });

    const link = document.createElement("a");
    link.download = `书海迷踪_R${String(state.meta.currentRound).padStart(2, "0")}_${fl.code}_${ui.viewMode}.png`;
    link.href = cvs.toDataURL("image/png");
    link.click();
  }

  function initViewportEvents() {
    cam.zoom = computeAutoZoom(false);
    const stage = document.getElementById("stage-3d");
    if (!stage) return;

    stage.addEventListener("contextmenu", (e) => e.preventDefault());

    stage.addEventListener("mousedown", (e) => {
      if (e.target.closest(".slab-header-plate")) return;
      isDragging = true;
      dragMode = e.button === 2 || e.shiftKey ? "pan" : "rotate";
      lastMouse = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener("mousemove", (e) => {
      if (!isDragging) return;
      const store = window.FantaSandbox.modules.store;
      const ui = store.getUi();
      const dx = e.clientX - lastMouse.x;
      const dy = e.clientY - lastMouse.y;
      lastMouse = { x: e.clientX, y: e.clientY };

      if (dragMode === "pan" || ui.cameraMode === "single2d") {
        cam.panX += dx;
        cam.panY += dy;
      } else {
        cam.yaw += dx * 0.35;
        cam.pitch = Math.max(12, Math.min(76, cam.pitch - dy * 0.3));
      }
      applyCameraTransform();
    });

    window.addEventListener("mouseup", () => {
      isDragging = false;
    });

    stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        cam.zoom = Math.max(0.35, Math.min(2.0, cam.zoom * factor));
        applyCameraTransform();
      },
      { passive: false }
    );

    window.addEventListener("resize", () => scheduleCrossLinksUpdate());

    document.getElementById("btn-cam-3d")?.addEventListener("click", () => resetCamera("iso3d"));
    document.getElementById("btn-cam-2d")?.addEventListener("click", () => resetCamera("single2d"));
    document.getElementById("btn-cam-reset")?.addEventListener("click", () => resetCamera());
  }

  return {
    renderStage,
    applyCameraTransform,
    computeAutoZoom,
    resetCamera,
    scheduleCrossLinksUpdate,
    exportCurrentFloorMapPng,
    initViewportEvents
  };
})();
