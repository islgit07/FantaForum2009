/**
 * 【右侧 DM 房间检视与全干预控制台模块 v2.2】
 * - 房间道具槽精简为仅保留 #1、#2 两槽（移除 #3 槽，契合 1d3 最多 2 件规则）
 * - 为房间整体、本层空间锚定、手记收录、残页注入、聊天室答题等所有单向状态补齐可逆「↺ 重置」按钮
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.modules.dmSidebar = (function () {
  function findPartyKeyCarriers(state, floorNum) {
    const rulesCfg = window.FantaSandbox.config.rules;
    const carriers = [];
    (state.party || []).forEach((member) => {
      (member.equipments || []).forEach((itemId, slotIdx) => {
        if (!itemId) return;
        const item = rulesCfg.items[itemId];
        if (!item) return;
        const matchesKey = item.isKey && item.keyFloor === floorNum;
        const matchesEraser = !!item.canEraseLock;
        if (matchesKey || matchesEraser) {
          carriers.push({
            memberId: member.id,
            memberName: member.name || "队员",
            slotIdx,
            item
          });
        }
      });
    });
    return carriers;
  }

  function findFirstEmptyPartySlot(state) {
    for (const member of state.party || []) {
      const equips = member.equipments || [null, null, null];
      for (let i = 0; i < 3; i++) {
        if (!equips[i]) return { member, slotIdx: i };
      }
    }
    return null;
  }

  /**
   * 固定仅维护 #1、#2 两个产物槽位，截断多余槽位
   */
  function ensureTwoLootSlots(room) {
    if (!Array.isArray(room.lootSlots)) room.lootSlots = [];
    if (room.lootSlots.length > 2) {
      room.lootSlots.length = 2;
    }
    while (room.lootSlots.length < 2) {
      room.lootSlots.push({ itemId: "none", picked: false });
    }
    return room.lootSlots;
  }

  function renderDmSidebar() {
    const store = window.FantaSandbox.modules.store;
    const mapEng = window.FantaSandbox.modules.mapEngine;
    const dungeonCfg = window.FantaSandbox.config.dungeon;
    const rulesCfg = window.FantaSandbox.config.rules;
    const monstersCfg = window.FantaSandbox.config.monsters;
    const loreCfg = window.FantaSandbox.config.lore;

    const state = store.getState();
    const ui = store.getUi();
    const container = document.getElementById("right-sidebar");
    if (!state || !container) return;

    const ctx = store.getSelectedRoomContext();
    if (!ctx) {
      container.innerHTML = `<div style="padding:14px;color:var(--fg-muted);">点击任意房间节点检视详情。</div>`;
      return;
    }

    const { floor, floorObj, room } = ctx;
    const isPartyHere =
      state.dungeon.currentFloor === floor && state.dungeon.currentRoomId === room.id;

    // 玩家迷雾视角
    if (ui.viewMode === "player_fog" && !room.visited && !room.intelRevealed && !floorObj.anchored) {
      container.innerHTML = `
        <div class="y2k-section">
          <div class="y2k-sec-head">
            <span>🌫 未知房间 [${room.id}]</span>
            <span>${floor === 0 ? "表界" : floor + "F"}</span>
          </div>
          <div class="y2k-sec-body">
            <div style="font-weight:700;margin-bottom:6px;">尚未踏足（玩家迷雾模式）</div>
            <div style="padding:8px;border:1px dashed var(--border-mid);background:var(--bg-panel-alt);">
              👂 <b>门外线索：</b>${room.sensoryText || loreCfg.sensoryCues.normal}
            </div>
          </div>
        </div>
      `;
      return;
    }

    // 1. 房间模板下拉
    const allTemplates = mapEng.getAllRoomTemplatesForFloor(floor);
    const roomTemplateOptionsHtml = allTemplates
      .map(
        (tpl) =>
          `<option value="${tpl.templateId}" ${tpl.templateId === room.templateId ? "selected" : ""}>${tpl.name}</option>`
      )
      .join("");

    // 2. 相邻通路与门锁
    const adjCorridors = floorObj.corridors.filter((c) => c.from === room.id || c.to === room.id);
    const keyCarriers = findPartyKeyCarriers(state, floor);

    const corridorsHtml = adjCorridors.length
      ? adjCorridors
          .map((corr) => {
            const otherId = corr.from === room.id ? corr.to : corr.from;
            const otherRm = floorObj.rooms.find((r) => r.id === otherId);
            const otherLabel = otherRm ? `${otherId} ${otherRm.name}` : otherId;

            let unlockActionsHtml = "";
            if (corr.state === "locked") {
              const carrierBtns = keyCarriers
                .map(
                  (kc) => `
                    <button class="y2k-btn primary" style="font-size:10.5px;padding:2px 6px;"
                      data-unlock-corr="${corr.id || `${corr.from}__${corr.to}`}" data-corr-from="${corr.from}" data-corr-to="${corr.to}"
                      data-member-id="${kc.memberId}" data-slot-idx="${kc.slotIdx}">
                      🔑 ${kc.memberName}开锁 (${kc.item.shortName}${kc.item.isMasterKey ? "·保留" : "·消耗"})
                    </button>
                  `
                )
                .join("");

              unlockActionsHtml = `
                <div style="margin-top:5px;display:flex;flex-wrap:wrap;gap:4px;">
                  ${carrierBtns || `<span style="font-size:10.5px;color:var(--accent-danger);">队内无人持有 ${floor}F 钥匙或万能橡皮</span>`}
                  <button class="y2k-btn danger" style="font-size:10.5px;padding:2px 6px;" data-force-pick-from="${corr.from}" data-force-pick-to="${corr.to}">
                    🔧 撬锁检定 (1d6 DC=4)
                  </button>
                </div>
              `;
            }

            return `
              <div style="padding:6px;border:1px solid var(--border-subtle);background:var(--bg-panel-alt);margin-bottom:5px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <span style="font-weight:700;font-size:11.5px;flex:1;min-width:0;">⇄ ${otherLabel}</span>
                  <select class="y2k-select" style="width:96px;flex-shrink:0;" data-corr-from="${corr.from}" data-corr-to="${corr.to}">
                    <option value="open" ${corr.state === "open" ? "selected" : ""}>🟢 畅通</option>
                    <option value="locked" ${corr.state === "locked" ? "selected" : ""}>🔒 上锁</option>
                    <option value="wall" ${corr.state === "wall" ? "selected" : ""}>🧱 封死</option>
                  </select>
                </div>
                ${unlockActionsHtml}
              </div>
            `;
          })
          .join("")
      : `<div style="color:var(--fg-muted);font-size:11px;">当前节点无同层邻接边</div>`;

    // 3. 房间产物仅保留 #1、#2 两槽
    const lootOptions = rulesCfg.getGenericLootOptionsForFloor(floor);
    const lootSlots = ensureTwoLootSlots(room);
    const lootSelectsHtml = [0, 1]
      .map((idx) => {
        const slotObj = lootSlots[idx];
        const curItem = slotObj && !slotObj.picked ? slotObj.itemId || "none" : "none";
        const opts = lootOptions
          .map(
            (opt) =>
              `<option value="${opt.id}" ${opt.id === curItem ? "selected" : ""}>${opt.label}</option>`
          )
          .join("");
        return `
          <div style="display:flex;align-items:center;gap:4px;margin-bottom:4px;">
            <span style="font-family:var(--font-mono);font-size:10.5px;width:24px;flex-shrink:0;">#${idx + 1}</span>
            <select class="y2k-select" style="flex:1;min-width:0;" data-loot-slot="${idx}">
              ${opts}
            </select>
            ${
              curItem !== "none"
                ? `<button class="y2k-btn primary" style="padding:2px 6px;font-size:10.5px;flex-shrink:0;" data-give-loot="${idx}">入包</button>`
                : ""
            }
          </div>
        `;
      })
      .join("");

    // 4. 房间怪物配置（严格隔离专属事件怪）
    const curMobInst = room.monster;
    const curMobDef = curMobInst ? monstersCfg[curMobInst.monsterId] : null;
    const isBoundMob = !!(curMobInst && curMobInst.isBoundEvent);

    const genericMonsters = Object.values(monstersCfg).filter((m) => m.isGenericPool === true);
    const mobSelectorOptions = [
      `<option value="none" ${!curMobInst ? "selected" : ""}>— 无怪物 —</option>`,
      ...(isBoundMob && curMobDef
        ? [`<option value="${curMobDef.id}" selected>📌 [专属绑定] ${curMobDef.name}</option>`]
        : []),
      ...genericMonsters.map(
        (m) =>
          `<option value="${m.id}" ${curMobInst && curMobInst.monsterId === m.id ? "selected" : ""}>${m.name} (${m.maxHp}HP)</option>`
      )
    ].join("");

    let monsterDetailHtml = "";
    if (curMobInst && curMobDef) {
      const displayName = curMobInst.weakened ? curMobDef.weakenedName : curMobDef.name;
      monsterDetailHtml = `
        <div class="monster-card ${curMobInst.weakened ? "is-weakened" : "is-berserk"}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;margin-bottom:5px;">
            <span style="font-weight:700;color:var(--accent-danger);font-size:12px;">
              ${curMobInst.defeated ? "✅ 已化解 · " : "⚔ "}${displayName}
            </span>
            <button class="y2k-btn" id="mob-reset-full" style="padding:0 5px;font-size:10px;" title="恢复怪物初始满血未削弱状态">↺ 重置怪物</button>
          </div>

          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-bottom:6px;">
            <span style="font-family:var(--font-mono);font-weight:700;">HP ${curMobInst.hp}/${curMobInst.maxHp}</span>
            <button class="tiny-btn" id="mob-hp-minus">-1</button>
            <button class="tiny-btn" id="mob-hp-plus">+1</button>
            <button class="y2k-btn ${curMobInst.weakened ? "primary" : ""}" style="padding:1px 6px;font-size:10.5px;" id="mob-toggle-weaken">
              ${curMobInst.weakened ? "✨ 规则削弱态 (点此取消)" : "📖 注入规则/削弱"}
            </button>
            <button class="y2k-btn ${curMobInst.defeated ? "" : "danger"}" style="padding:1px 6px;font-size:10.5px;" id="mob-toggle-defeat">
              ${curMobInst.defeated ? "↺ 复活" : "✔ 击破"}
            </button>
          </div>

          <div style="font-size:11px;line-height:1.4;margin-bottom:3px;">
            <b>目标：</b>${curMobDef.attackTarget}<br/>
            <b>机制：</b>${curMobInst.weakened ? curMobDef.weakenedRule : curMobDef.skills}
          </div>
          <div style="font-size:11px;line-height:1.4;color:var(--accent-primary);">
            <b>对策：</b>${curMobDef.solution}
          </div>
        </div>
      `;
    }

    // 5. 房间专属事件卡（全部配备重置按钮！）
    let specialEventHtml = "";
    if (room.role === "guide_desk") {
      const hasCartographer =
        floor === 2 &&
        floorObj.rooms.some(
          (r) => r.monster && r.monster.monsterId === "mob_cartographer" && !r.monster.defeated
        );
      specialEventHtml += `
        <div style="padding:7px;border:1px solid var(--accent-primary);background:var(--bg-panel-alt);margin-bottom:6px;">
          <div style="font-weight:700;margin-bottom:4px;">🖥 索书导览台</div>
          ${
            hasCartographer
              ? `<div style="color:var(--accent-danger);font-size:11px;margin-bottom:5px;">⚠ 本层《测绘家》未清除，导览屏乱码中。</div>`
              : ""
          }
          <div style="display:flex;flex-wrap:wrap;gap:5px;">
            ${
              floorObj.anchored
                ? `
                  <button class="y2k-btn primary" disabled>✅ 本层已锚定</button>
                  <button class="y2k-btn" id="btn-unanchor-floor">↺ 取消锚定</button>
                `
                : `<button class="y2k-btn primary" id="btn-anchor-floor">🗺 刷卡锚定全层地图 & 升降梯</button>`
            }
            ${
              floor >= 2 && floor <= 5
                ? `<button class="y2k-btn" id="btn-claim-guide-key">🔑 发放保底 ${floor}F 钥匙</button>`
                : ""
            }
          </div>
        </div>
      `;
    }

    if (room.fixedDiaryId) {
      const diary = loreCfg.diaries.find((d) => d.id === room.fixedDiaryId);
      const collected = state.globalResources.diaries.includes(room.fixedDiaryId);
      if (diary) {
        specialEventHtml += `
          <div style="padding:7px;border:1px solid var(--border-mid);background:var(--bg-panel-alt);margin-bottom:6px;">
            <div style="font-weight:700;">📓 ${diary.title}</div>
            <div style="font-size:11px;color:var(--fg-secondary);margin:3px 0 5px;">${diary.summary}</div>
            <div style="display:flex;flex-wrap:wrap;gap:5px;">
              ${
                collected
                  ? `
                    <button class="y2k-btn" disabled>✅ 已收录</button>
                    <button class="y2k-btn" id="btn-reset-diary">↺ 重置未收录 (-1 EXP)</button>
                  `
                  : `<button class="y2k-btn primary" id="btn-collect-diary">📥 收录手记 (+1 EXP)</button>`
              }
            </div>
          </div>
        `;
      }
    }

    if (room.fixedShardId) {
      const shard = loreCfg.shards.find((s) => s.id === room.fixedShardId);
      const collected = state.globalResources.shards.includes(room.fixedShardId);
      if (shard) {
        specialEventHtml += `
          <div style="padding:7px;border:1px solid var(--accent-danger);background:var(--bg-panel-alt);margin-bottom:6px;">
            <div style="font-weight:700;color:var(--accent-danger);">📄 ${shard.title}</div>
            <div style="font-size:11px;color:var(--fg-secondary);margin:3px 0 5px;">${shard.desc}</div>
            <div style="display:flex;flex-wrap:wrap;gap:5px;">
              ${
                collected
                  ? `
                    <button class="y2k-btn" disabled>✅ 已注入规则</button>
                    <button class="y2k-btn" id="btn-reset-shard">↺ 重置未读 & 恢复原体</button>
                  `
                  : `<button class="y2k-btn danger" id="btn-collect-shard">⚡ 诵读残页 (+1 EXP & 削弱原体)</button>`
              }
            </div>
          </div>
        `;
      }
    }

    if (room.puzzleId && loreCfg.chatroomPuzzles[room.puzzleId]) {
      const pz = loreCfg.chatroomPuzzles[room.puzzleId];
      specialEventHtml += `
        <div style="padding:7px;border:1px solid var(--accent-primary);background:var(--bg-panel-alt);margin-bottom:6px;">
          <div style="font-weight:700;color:var(--accent-primary);">📟 聊天室求助 · ${pz.category}</div>
          <div style="font-size:11px;white-space:pre-wrap;margin:4px 0;padding:5px;border:1px dashed var(--border-subtle);background:var(--bg-panel);">${pz.question}</div>
          <div style="font-size:11px;color:var(--accent-ok);margin-bottom:6px;"><b>答案：</b>${pz.answer}</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;">
            <button class="y2k-btn" id="btn-copy-puzzle">📋 复制题面</button>
            ${
              room.puzzleSolved
                ? `
                  <button class="y2k-btn" disabled>✅ 已解开领奖</button>
                  <button class="y2k-btn" id="btn-reset-puzzle">↺ 重置未解</button>
                `
                : `<button class="y2k-btn primary" id="btn-solve-puzzle">🎉 答对发奖 (+1EXP / 指令+1)</button>`
            }
          </div>
        </div>
      `;
    }

    if (room.role === "stairs_down" || room.portalTargetFloor || (floor === 0 && room.templateId === "r0_library_hq")) {
      const destFloor = floor === 0 ? 5 : room.targetFloor || room.portalTargetFloor;
      if (destFloor) {
        specialEventHtml += `
          <div style="margin-bottom:6px;">
            <button class="y2k-btn danger" style="width:100%;" id="btn-jump-floor" data-dest-floor="${destFloor}">
              🚪 带队进入 ${destFloor}F ${room.portalType ? "(随机落点)" : ""}
            </button>
          </div>
        `;
      }
    }

    container.innerHTML = `
      <!-- 区块 A：当前房间信息与替换 -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>📍 ${room.id} // ${floor === 0 ? "表界" : floor + "F"} (${isPartyHere ? "★小队在此" : room.visited ? "已探" : "迷雾"})</span>
          <button class="y2k-btn" id="btn-reset-this-room" style="padding:0 5px;font-size:10px;" title="将本房事件、怪物、道具恢复为初始状态">↺ 重置本房</button>
        </div>
        <div class="y2k-sec-body">
          <div style="font-size:14px;font-weight:900;margin-bottom:4px;">${room.name}</div>
          <div style="font-size:11.5px;color:var(--fg-secondary);margin-bottom:8px;line-height:1.42;">${room.desc}</div>

          <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px;">
            ${
              !isPartyHere
                ? `<button class="y2k-btn danger" id="btn-move-party-here">🚩 移至此房间 (+1轮)</button>`
                : `<button class="y2k-btn primary" disabled>🚩 小队当前在此</button>`
            }
            <button class="y2k-btn" id="btn-toggle-visited">
              ${room.visited ? "👁 设回迷雾" : "👁 揭开迷雾"}
            </button>
          </div>

          <div class="dm-field-row" style="margin-bottom:0;">
            <label class="dm-field-label">替换房间类型（${floor === 0 ? "0F" : floor + "F"} 房间池）：</label>
            <select class="y2k-select" id="dm-room-template-select" style="width:100%;">
              ${roomTemplateOptionsHtml}
            </select>
          </div>
        </div>
      </div>

      ${
        specialEventHtml
          ? `
            <div class="y2k-section">
              <div class="y2k-sec-head"><span>✨ 房间专属事件</span></div>
              <div class="y2k-sec-body">${specialEventHtml}</div>
            </div>
          `
          : ""
      }

      <!-- 区块 B：相邻通路与门锁 -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>🚪 相邻门锁与通路</span>
          <span>${adjCorridors.length} 条</span>
        </div>
        <div class="y2k-sec-body">
          ${corridorsHtml}
        </div>
      </div>

      <!-- 区块 C：房间道具与钥匙（仅 #1、#2 槽） -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>🎁 房间道具与钥匙 (最多2槽)</span>
          <button class="y2k-btn" style="padding:1px 6px;font-size:10.5px;" id="btn-reroll-loot">🎲 1d3重骰</button>
        </div>
        <div class="y2k-sec-body">
          ${lootSelectsHtml}
        </div>
      </div>

      <!-- 区块 D：驻留怪物配置 -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>👾 房间怪物配置</span>
          ${
            isBoundMob
              ? `<span style="font-size:10px;opacity:0.9;">📌 专属绑定</span>`
              : `<button class="y2k-btn" style="padding:1px 6px;font-size:10.5px;" id="btn-reroll-mob" title="按本层/本房模组设定权重从通用池随机抽选（含无怪物）">🎲 随机</button>`
          }
        </div>
        <div class="y2k-sec-body">
          <select class="y2k-select" id="dm-mob-select" style="width:100%;">
            ${mobSelectorOptions}
          </select>
          ${monsterDetailHtml}
        </div>
      </div>

      <!-- 区块 E：楼层锚定控制、太古屋重排与备注 -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>🌀 本层控制 (${floorObj.fixedLayout ? "固定层" : floorObj.anchored ? "⚓已锚定" : "🌀游移态"})</span>
          ${
            !floorObj.fixedLayout
              ? `<button class="y2k-btn" id="btn-toggle-floor-anchor" style="padding:0 5px;font-size:10px;">
                  ${floorObj.anchored ? "↺ 取消锚定" : "⚓ 设为锚定"}
                </button>`
              : ""
          }
        </div>
        <div class="y2k-sec-body">
          ${
            !dungeonCfg.floors[floor]?.fixedLayout
              ? `
                <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px;">
                  <button class="y2k-btn danger" style="flex:1;" id="btn-reshuffle-unvisited">🌀 太古屋重排本层</button>
                  <button class="y2k-btn" id="btn-regen-whole-floor">🔄 重生整层</button>
                </div>
              `
              : ""
          }
          <label class="dm-field-label">DM 备忘：</label>
          <textarea class="y2k-textarea" id="dm-room-notes" rows="2" style="width:100%;" placeholder="输入房间临时状态、掉落或剧情备忘...">${room.dmNotes || ""}</textarea>
        </div>
      </div>
    `;

    // ================= 绑定交互 =================
    container.querySelector("#btn-reset-this-room")?.addEventListener("click", () => {
      const tpl = mapEng.findTemplateById(floor, room.templateId);
      if (!tpl) return;
      store.commitMutation((st) => {
        if (room.fixedDiaryId) {
          const dIdx = st.globalResources.diaries.indexOf(room.fixedDiaryId);
          if (dIdx !== -1) {
            st.globalResources.diaries.splice(dIdx, 1);
            st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - 1);
          }
        }
        if (room.fixedShardId) {
          const sIdx = st.globalResources.shards.indexOf(room.fixedShardId);
          if (sIdx !== -1) {
            st.globalResources.shards.splice(sIdx, 1);
            st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - 1);
          }
        }
        const fresh = mapEng.instantiateRoomFromTemplate(
          floor,
          room.id,
          tpl,
          room.gx,
          room.gy,
          isPartyHere
        );
        Object.assign(room, fresh);
        ensureTwoLootSlots(room);
      }, "重置本房初始态");
    });

    container.querySelector("#btn-move-party-here")?.addEventListener("click", () => {
      store.movePartyToRoom(floor, room.id, { advanceRound: true });
    });

    container.querySelector("#btn-toggle-visited")?.addEventListener("click", () => {
      store.commitMutation(() => {
        room.visited = !room.visited;
        room.intelRevealed = room.visited;
      }, "切换迷雾");
    });

    container.querySelector("#dm-room-template-select")?.addEventListener("change", (e) => {
      const tpl = mapEng.findTemplateById(floor, e.target.value);
      if (!tpl) return;
      store.commitMutation(() => {
        const fresh = mapEng.instantiateRoomFromTemplate(
          floor,
          room.id,
          tpl,
          room.gx,
          room.gy,
          room.visited
        );
        Object.assign(room, fresh);
        ensureTwoLootSlots(room);
      }, "替换房间");
    });

    container.querySelectorAll("select[data-corr-from]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const from = sel.dataset.corrFrom;
        const to = sel.dataset.corrTo;
        const target = floorObj.corridors.find((c) => c.from === from && c.to === to);
        if (!target) return;
        store.commitMutation(() => {
          target.state = sel.value;
        }, "改通路");
      });
    });

    container.querySelectorAll("[data-unlock-corr]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const from = btn.dataset.corrFrom;
        const to = btn.dataset.corrTo;
        const memberId = btn.dataset.memberId;
        const slotIdx = Number(btn.dataset.slotIdx);
        store.commitMutation((st) => {
          const corr = floorObj.corridors.find((c) => c.from === from && c.to === to);
          const member = st.party.find((m) => m.id === memberId);
          if (!corr || !member) return;
          const itemId = member.equipments[slotIdx];
          const item = rulesCfg.items[itemId];
          corr.state = "open";
          if (item && !item.isMasterKey) {
            member.equipments[slotIdx] = null;
          }
        }, "钥匙开锁");
      });
    });

    container.querySelectorAll("[data-force-pick-from]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const from = btn.dataset.forcePickFrom;
        const to = btn.dataset.forcePickTo;
        const roll = mapEng.randInt(1, 6);
        store.commitMutation(() => {
          const corr = floorObj.corridors.find((c) => c.from === from && c.to === to);
          if (corr && roll >= 4) corr.state = "open";
          store.getUi().lastDiceResult = {
            kind: "check",
            formula: `撬锁1d6[${roll}]`,
            finalVal: roll,
            dc: 4,
            tag: roll >= 4 ? "✔门锁已开" : "✘未撬开",
            status: roll >= 4 ? "pass" : "fail"
          };
        }, "撬锁检定");
      });
    });

    container.querySelector("#btn-reroll-loot")?.addEventListener("click", () => {
      store.commitMutation(() => {
        room.lootSlots = mapEng.rollGenericLootForFloor(floor);
        ensureTwoLootSlots(room);
      }, "重骰产物");
    });

    container.querySelectorAll("[data-loot-slot]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const idx = Number(sel.dataset.lootSlot);
        store.commitMutation(() => {
          ensureTwoLootSlots(room);
          room.lootSlots[idx] = { itemId: sel.value, picked: false };
        }, "指定产物");
      });
    });

    container.querySelectorAll("[data-give-loot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.giveLoot);
        ensureTwoLootSlots(room);
        const itemId = room.lootSlots[idx]?.itemId;
        if (!itemId || itemId === "none") return;
        const emptyTarget = findFirstEmptyPartySlot(state);
        if (!emptyTarget) {
          alert("全队装备栏已满，请先在下方角色卡腾出空槽！");
          return;
        }
        store.commitMutation(() => {
          emptyTarget.member.equipments[emptyTarget.slotIdx] = itemId;
          room.lootSlots[idx] = { itemId: "none", picked: true };
        }, "拾取道具");
      });
    });

    container.querySelector("#dm-mob-select")?.addEventListener("change", (e) => {
      const mobId = e.target.value;
      store.commitMutation(() => {
        room.monster = mobId === "none" ? null : mapEng.createMonsterInstance(mobId, false);
      }, "更改怪物");
    });

    container.querySelector("#btn-reroll-mob")?.addEventListener("click", () => {
      const tpl = mapEng.findTemplateById(floor, room.templateId);
      store.commitMutation(() => {
        room.monster = mapEng.rollGenericMonsterForFloor(floor, tpl, true);
      }, "随机抽取通用池怪物");
    });

    container.querySelector("#mob-reset-full")?.addEventListener("click", () => {
      store.commitMutation(() => {
        if (!room.monster) return;
        const def = monstersCfg[room.monster.monsterId];
        if (!def) return;
        room.monster.weakened = false;
        room.monster.defeated = false;
        room.monster.maxHp = def.maxHp;
        room.monster.hp = def.maxHp;
      }, "重置怪物初始态");
    });

    container.querySelector("#mob-hp-minus")?.addEventListener("click", () => {
      store.commitMutation(() => {
        if (!room.monster) return;
        room.monster.hp = Math.max(0, room.monster.hp - 1);
        if (room.monster.hp === 0) room.monster.defeated = true;
      }, "怪物扣血");
    });

    container.querySelector("#mob-hp-plus")?.addEventListener("click", () => {
      store.commitMutation(() => {
        if (!room.monster) return;
        room.monster.hp = Math.min(room.monster.maxHp, room.monster.hp + 1);
      }, "怪物回血");
    });

    container.querySelector("#mob-toggle-weaken")?.addEventListener("click", () => {
      store.commitMutation(() => {
        if (!room.monster) return;
        const def = monstersCfg[room.monster.monsterId];
        room.monster.weakened = !room.monster.weakened;
        if (room.monster.weakened && def) {
          room.monster.maxHp = def.weakenedMaxHp;
          room.monster.hp = Math.min(room.monster.hp, def.weakenedMaxHp);
        } else if (def) {
          room.monster.maxHp = def.maxHp;
          room.monster.hp = def.maxHp;
        }
      }, "切换削弱态");
    });

    container.querySelector("#mob-toggle-defeat")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        if (!room.monster) return;
        room.monster.defeated = !room.monster.defeated;
        const gain = room.monster.monsterId === "mob_dead_corps" ? 2 : 1;
        if (room.monster.defeated) {
          st.globalResources.scrollExp = (st.globalResources.scrollExp || 0) + gain;
        } else {
          st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - gain);
        }
      }, "切换击破");
    });

    container.querySelector("#btn-anchor-floor")?.addEventListener("click", () => {
      store.commitMutation(() => {
        floorObj.anchored = true;
      }, "锚定楼层");
    });

    container.querySelector("#btn-unanchor-floor")?.addEventListener("click", () => {
      store.commitMutation(() => {
        floorObj.anchored = false;
      }, "取消楼层锚定");
    });

    container.querySelector("#btn-toggle-floor-anchor")?.addEventListener("click", () => {
      store.commitMutation(() => {
        floorObj.anchored = !floorObj.anchored;
      }, "切换本层锚定");
    });

    container.querySelector("#btn-claim-guide-key")?.addEventListener("click", () => {
      const emptyTarget = findFirstEmptyPartySlot(state);
      if (!emptyTarget) {
        alert("全队装备栏均已满，请先腾出 1 格空槽再领取钥匙！");
        return;
      }
      const isMaster = mapEng.randInt(1, 6) === 6;
      const keyId = isMaster ? `master_key_${floor}f` : `key_${floor}f`;
      store.commitMutation(() => {
        emptyTarget.member.equipments[emptyTarget.slotIdx] = keyId;
      }, "发放保底钥匙");
    });

    container.querySelector("#btn-collect-diary")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        if (!st.globalResources.diaries.includes(room.fixedDiaryId)) {
          st.globalResources.diaries.push(room.fixedDiaryId);
          st.globalResources.scrollExp = (st.globalResources.scrollExp || 0) + 1;
        }
      }, "收录手记");
    });

    container.querySelector("#btn-reset-diary")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        const idx = st.globalResources.diaries.indexOf(room.fixedDiaryId);
        if (idx !== -1) {
          st.globalResources.diaries.splice(idx, 1);
          st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - 1);
        }
      }, "重置手记未收录");
    });

    container.querySelector("#btn-collect-shard")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        if (!st.globalResources.shards.includes(room.fixedShardId)) {
          st.globalResources.shards.push(room.fixedShardId);
          st.globalResources.scrollExp = (st.globalResources.scrollExp || 0) + 1;
        }
        if (room.monster) {
          const def = monstersCfg[room.monster.monsterId];
          room.monster.weakened = true;
          if (def) {
            room.monster.maxHp = def.weakenedMaxHp;
            room.monster.hp = Math.min(room.monster.hp, def.weakenedMaxHp);
          }
        }
      }, "诵读残页");
    });

    container.querySelector("#btn-reset-shard")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        const idx = st.globalResources.shards.indexOf(room.fixedShardId);
        if (idx !== -1) {
          st.globalResources.shards.splice(idx, 1);
          st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - 1);
        }
        if (room.monster) {
          const def = monstersCfg[room.monster.monsterId];
          room.monster.weakened = false;
          room.monster.defeated = false;
          if (def) {
            room.monster.maxHp = def.maxHp;
            room.monster.hp = def.maxHp;
          }
        }
      }, "重置残页与原体");
    });

    container.querySelector("#btn-copy-puzzle")?.addEventListener("click", () => {
      const pz = loreCfg.chatroomPuzzles[room.puzzleId];
      if (!pz) return;
      navigator.clipboard?.writeText(`【公共聊天室连线求助 · ${pz.roomName}】\n${pz.question}`);
    });

    container.querySelector("#btn-solve-puzzle")?.addEventListener("click", () => {
      const pz = loreCfg.chatroomPuzzles[room.puzzleId];
      if (!pz || room.puzzleSolved) return;
      store.commitMutation((st) => {
        room.puzzleSolved = true;
        st.globalResources.scrollExp = (st.globalResources.scrollExp || 0) + 1;
        st.globalResources.forceCommandCount += 1;
        st.globalResources.forceCommandMax = Math.max(
          st.globalResources.forceCommandMax,
          st.globalResources.forceCommandCount
        );
        if (pz.revealStairsOnSolve) {
          const stairsRm = floorObj.rooms.find((r) => r.role === "stairs_down");
          if (stairsRm) stairsRm.intelRevealed = true;
        }
        (pz.bonusItems || []).forEach((bItemId) => {
          const empty = findFirstEmptyPartySlot(st);
          if (empty) empty.member.equipments[empty.slotIdx] = bItemId;
        });
      }, "解开聊天室谜题");
    });

    container.querySelector("#btn-reset-puzzle")?.addEventListener("click", () => {
      if (!room.puzzleSolved) return;
      store.commitMutation((st) => {
        room.puzzleSolved = false;
        st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - 1);
        st.globalResources.forceCommandCount = Math.max(0, st.globalResources.forceCommandCount - 1);
      }, "重置聊天室谜题");
    });

    container.querySelector("#btn-jump-floor")?.addEventListener("click", (e) => {
      const destFloor = Number(e.currentTarget.dataset.destFloor);
      const destFlObj = store.getFloorObj(destFloor);
      if (!destFlObj) return;
      let targetRoom = destFlObj.rooms.find((r) => r.role === "entry") || destFlObj.rooms[0];
      if (room.portalType === "chute" || room.portalType === "ink_crack") {
        const link = (state.dungeon.crossFloorLinks || []).find(
          (l) => l.fromRoomId === room.id && l.toFloor === destFloor
        );
        if (link) {
          link.discovered = true;
          targetRoom = destFlObj.rooms.find((r) => r.id === link.toRoomId) || targetRoom;
        } else {
          targetRoom = destFlObj.rooms[mapEng.randInt(0, destFlObj.rooms.length - 1)];
        }
      }
      if (room.portalType === "ink_crack") {
        store.commitMutation((st) => {
          st.globalResources.bossSearchProgress = Math.min(4, (st.globalResources.bossSearchProgress || 0) + 1);
        }, "渗墨门进度+1");
      }
      store.movePartyToRoom(destFloor, targetRoom.id, { advanceRound: true });
    });

    container.querySelector("#btn-reshuffle-unvisited")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        const pinnedId = st.dungeon.currentFloor === floor ? st.dungeon.currentRoomId : null;
        mapEng.shiftFloorRoomLayout(floorObj, pinnedId);
      }, "太古屋重排");
    });

    container.querySelector("#btn-regen-whole-floor")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        const idx = st.dungeon.floors.findIndex((f) => f.floor === floor);
        if (idx === -1) return;
        const freshFl = mapEng.generateSingleFloor(floor, st.dungeon.currentFloor === floor);
        st.dungeon.floors[idx] = freshFl;
        if (st.dungeon.currentFloor === floor) {
          st.dungeon.currentRoomId = freshFl.rooms[0].id;
        }
        ui.selectedRoomId = freshFl.rooms[0].id;
      }, "重生整层");
    });

    container.querySelector("#dm-room-notes")?.addEventListener("change", (e) => {
      store.commitMutation(() => {
        room.dmNotes = e.target.value;
      }, "更新备忘");
    });
  }

  return {
    renderDmSidebar
  };
})();
