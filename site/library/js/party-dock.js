/**
 * 【地图窗底部内嵌小队栏 v2.1】
 * - 迁入中央地图窗底部（支持一键收起/展开），导出发帖图时同步绘出
 * - 清空可填栏预填文字，统一使用底纹灰字 placeholder 提示
 * - 站位标签精简为“1号位/2号位…”，加回实时状态 Buff 栏（预设选单 + 自定义自填）
 * - 头像上传支持社交软件式正方形拖拽平移 + 滚轮缩放裁剪框（适配全身立绘截头）
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.modules.partyDock = (function () {
  let dragMemberIndex = null;
  let activeSlotEditor = null; // { memberId, slotIdx }
  let activeBuffMemberId = null;
  let activeClairvoyanceModal = false;

  function buildGenericInvestigatorSvg(seedNum) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
      <defs>
        <radialGradient id="g${seedNum}" cx="50%" cy="40%" r="65%">
          <stop offset="0%" stop-color="#f1f5f9"/>
          <stop offset="68%" stop-color="#94a3b8"/>
          <stop offset="100%" stop-color="#334155"/>
        </radialGradient>
      </defs>
      <rect width="160" height="160" fill="url(#g${seedNum})"/>
      <path d="M24 160 C32 122 52 112 80 112 C108 112 128 122 136 160 Z" fill="#334155" stroke="#0f172a" stroke-width="4"/>
      <circle cx="80" cy="70" r="32" fill="#f8fafc" stroke="#0f172a" stroke-width="4"/>
      <path d="M48 66 Q80 32 112 66 L108 50 Q80 26 52 50 Z" fill="#1e293b" stroke="#0f172a" stroke-width="3"/>
      <circle cx="68" cy="72" r="3.5" fill="#0f172a"/>
      <circle cx="92" cy="72" r="3.5" fill="#0f172a"/>
      <line x1="72" y1="88" x2="88" y2="88" stroke="#0f172a" stroke-width="3"/>
    </svg>`;
  }

  function renderPartyDock() {
    const store = window.FantaSandbox.modules.store;
    const rulesCfg = window.FantaSandbox.config.rules;
    const state = store.getState();
    const ui = store.getUi();
    const container = document.getElementById("bottom-party-dock");
    if (!state || !container) return;

    container.classList.toggle("is-collapsed", !!ui.partyDockCollapsed);

    const party = state.party || [];

    const cardsHtml = party
      .map((m, idx) => {
        const total = party.length;
        const isFirst = idx === 0;
        const isLast = idx === total - 1;
        const rankClass = isFirst && total > 1 ? "front-rank" : isLast ? "rear-rank" : "";

        const buffOpts = rulesCfg.prologueBuffs
          .map(
            (b) =>
              `<option value="${b.id}" ${m.prologueBuff === b.id ? "selected" : ""}>${b.label}</option>`
          )
          .join("");

        const sanPips = [];
        for (let s = 1; s <= (m.maxSan || 3); s++) {
          sanPips.push(
            `<span class="san-pip ${s <= m.san ? "on" : ""}" data-member-san="${m.id}" data-san-val="${s}" title="SAN=${s}"></span>`
          );
        }

        // 实时状态 Buff 角标
        const memberBuffs = Array.isArray(m.buffs) ? m.buffs : [];
        const buffsChipsHtml = memberBuffs
          .map(
            (bf, bIdx) =>
              `<span class="buff-chip kind-${bf.kind || "debuff"}" data-remove-buff="${m.id}:${bIdx}" title="点击移除状态">${bf.label} ×</span>`
          )
          .join("");

        // 3 格独立装备槽
        const slotsHtml = [0, 1, 2]
          .map((sIdx) => {
            const itemId = m.equipments ? m.equipments[sIdx] : null;
            const item = itemId ? rulesCfg.items[itemId] : null;
            if (!item) {
              return `<button class="equip-slot-btn" data-slot-edit="${m.id}:${sIdx}" title="点击配置装备/钥匙">空</button>`;
            }
            const cls = item.lockedSlot ? "is-bound" : item.isKey ? "has-key" : "has-item";
            const prefix = item.lockedSlot ? "🔒" : item.isKey ? "🔑" : "";
            return `<button class="equip-slot-btn ${cls}" data-slot-edit="${m.id}:${sIdx}" title="${item.name}：${item.desc}">
              ${prefix}${item.shortName || item.name}
            </button>`;
          })
          .join("");

        const dyingHtml =
          m.hp <= 0
            ? `
              <div style="display:flex;align-items:center;justify-content:space-between;background:var(--accent-danger);color:#fff;padding:1px 4px;font-size:10px;font-weight:700;">
                <span>濒死豁免</span>
                <span>成:${m.deathSaves?.success || 0}/3 <button class="tiny-btn" data-ds="${m.id}:s" style="width:14px;height:14px;">+</button></span>
                <span>败:${m.deathSaves?.fail || 0}/3 <button class="tiny-btn" data-ds="${m.id}:f" style="width:14px;height:14px;">+</button></span>
                <button class="tiny-btn" data-ds="${m.id}:r" title="重置豁免" style="width:15px;height:14px;">↺</button>
              </div>
            `
            : "";

        return `
          <div class="member-card ${m.hp <= 0 ? "is-dying" : ""} ${m.isCompanion ? "is-companion" : ""}"
               draggable="true" data-member-idx="${idx}">
            <div class="member-avatar-col">
              <div class="avatar-frame" data-edit-avatar="${m.id}" title="点击上传/裁剪头像并调整网点色">
                ${
                  m.avatar?.processedDataUrl
                    ? `<img src="${m.avatar.processedDataUrl}" alt="${m.name || "角色"}"/>`
                    : `<div style="display:flex;align-items:center;justify-content:center;height:100%;font-size:11px;font-weight:700;">上传头像</div>`
                }
                <div class="avatar-edit-hint">✂ 裁剪/换色</div>
              </div>
              <div class="rank-pill ${rankClass}" title="左右拖拽卡片交换站位">⠿ ${idx + 1}号位</div>
            </div>

            <div class="member-info-col">
              <div class="member-top-row">
                <input type="text" class="member-name-input" data-name-id="${m.id}" value="${m.name || ""}" placeholder="角色姓名" />
                <div style="display:flex;gap:3px;align-items:center;flex-shrink:0;">
                  ${
                    m.isCompanion || m.prologueBuff === "clairvoyance"
                      ? `<button class="y2k-btn primary" style="padding:1px 5px;font-size:10px;" id="btn-luoming-eye" ${m.san <= 0 ? "disabled" : ""} title="看穿当前异常 / 隔墙透视邻房">👁澄明</button>`
                      : ""
                  }
                  ${
                    !m.isCompanion
                      ? `<button class="tiny-btn" data-remove-member="${m.id}" title="移除该角色">✕</button>`
                      : ""
                  }
                </div>
              </div>

              <div style="display:flex;gap:4px;align-items:center;">
                <input type="text" class="y2k-input" data-player-id="${m.id}" value="${m.player || ""}" placeholder="${m.isCompanion ? "随行NPC" : "设主"}" style="width:74px;padding:1px 4px;font-size:10.5px;"/>
                <select class="y2k-select" data-buff-id="${m.id}" style="flex:1;padding:1px 3px;font-size:10.5px;" title="序章固有专精">
                  ${buffOpts}
                </select>
              </div>

              <div class="stat-bars-row">
                <div class="stat-ctrl">
                  <span>HP</span>
                  <button class="tiny-btn" data-hp-delta="${m.id}:-1">-</button>
                  <span style="color:${m.hp <= 2 ? "var(--accent-danger)" : "var(--fg-primary)"};min-width:28px;text-align:center;">${m.hp}/${m.maxHp}</span>
                  <button class="tiny-btn" data-hp-delta="${m.id}:1">+</button>
                </div>

                <div class="stat-ctrl">
                  <span>SAN</span>
                  <button class="tiny-btn" data-san-zero="${m.id}" title="当前 SAN=${m.san}（点击直接归零）" style="font-size:10px;width:16px;color:${m.san <= 0 ? "var(--accent-danger)" : "var(--fg-primary)"};">${m.san}</button>
                  <div class="san-pips">${sanPips.join("")}</div>
                  ${m.san <= 0 ? `<span class="san-zero-warn">错乱</span>` : ""}
                </div>
              </div>

              ${dyingHtml}

              <!-- 调查员实时 Buff / 异常状态简要标记栏 -->
              <div class="member-buffs-row">
                ${buffsChipsHtml}
                <button class="buff-add-btn" data-open-buff-modal="${m.id}">+Buff</button>
              </div>

              <div class="equip-slots-row">
                ${slotsHtml}
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="party-dock-header">
        <span>👥 小队队列 (${party.length}人 · 左右拖拽卡片换位)</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <button class="y2k-btn primary" id="btn-add-investigator" style="padding:1px 8px;font-size:11px;">+ 新增角色</button>
          <button class="y2k-btn" id="btn-toggle-party-collapse" style="padding:1px 7px;font-size:10.5px;">
            ${ui.partyDockCollapsed ? "▲ 展开小队栏" : "▼ 收起"}
          </button>
        </div>
      </div>
      <div class="party-cards-strip" id="party-cards-strip">
        ${cardsHtml}
      </div>
    `;

    // ================= 绑定交互事件 =================
    container.querySelector("#btn-toggle-party-collapse")?.addEventListener("click", () => {
      ui.partyDockCollapsed = !ui.partyDockCollapsed;
      store.notify("party_collapse_toggled");
      setTimeout(() => {
        window.FantaSandbox.modules.viewport3d.scheduleCrossLinksUpdate();
      }, 30);
    });

    // 1. 新增调查员（姓名与设主均留空，用 placeholder 灰字提示，默认插入罗明之前）
    container.querySelector("#btn-add-investigator")?.addEventListener("click", async () => {
      const palettes = window.FantaSandbox.config.party.avatarPalettes;
      const avatarMod = window.FantaSandbox.modules.avatarHalftone;
      const nextNum = state.party.length;
      const colorPick = palettes[nextNum % palettes.length].hex;
      const svgUrl = avatarMod.svgStringToDataUrl(buildGenericInvestigatorSvg(nextNum));
      const processedUrl = await avatarMod.renderFromSourceUrl(svgUrl, {
        color: colorPick,
        mode: "bayer4",
        threshold: 128,
        contrast: 1.2,
        edgeStrength: 0.6,
        cropZoom: 1,
        cropPanX: 0,
        cropPanY: 0
      });

      const newMember = {
        id: `oc_${Date.now().toString(36)}`,
        isCompanion: false,
        name: "",
        player: "",
        prologueBuff: "combat",
        buffs: [],
        hp: 8,
        maxHp: 8,
        san: 3,
        maxSan: 3,
        deathSaves: { success: 0, fail: 0 },
        avatar: {
          sourceDataUrl: svgUrl,
          processedDataUrl: processedUrl,
          color: colorPick,
          mode: "bayer4",
          threshold: 128,
          contrast: 1.2,
          edgeStrength: 0.6,
          cropZoom: 1,
          cropPanX: 0,
          cropPanY: 0
        },
        equipments: [null, null, null]
      };

      store.commitMutation((st) => {
        const luoIdx = st.party.findIndex((p) => p.isCompanion);
        if (luoIdx !== -1) {
          st.party.splice(luoIdx, 0, newMember);
        } else {
          st.party.push(newMember);
        }
      }, "新增调查员");
    });

    // 2. 拖拽交换站位
    container.querySelectorAll(".member-card").forEach((card) => {
      card.addEventListener("dragstart", (e) => {
        if (["INPUT", "SELECT", "BUTTON"].includes(e.target.tagName)) {
          e.preventDefault();
          return;
        }
        dragMemberIndex = Number(card.dataset.memberIdx);
        card.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
      });
      card.addEventListener("dragend", () => {
        card.classList.remove("is-dragging");
        dragMemberIndex = null;
      });
      card.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      });
      card.addEventListener("drop", (e) => {
        e.preventDefault();
        const targetIdx = Number(card.dataset.memberIdx);
        if (dragMemberIndex === null || dragMemberIndex === targetIdx) return;
        store.commitMutation((st) => {
          const [moved] = st.party.splice(dragMemberIndex, 1);
          st.party.splice(targetIdx, 0, moved);
        }, "调整站位");
      });
    });

    // 3. 修改姓名、设主、序章专精、移除角色
    container.querySelectorAll("[data-name-id]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const m = state.party.find((p) => p.id === inp.dataset.nameId);
        if (m) store.commitMutation(() => { m.name = inp.value.trim(); }, "改名");
      });
    });
    container.querySelectorAll("[data-player-id]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const m = state.party.find((p) => p.id === inp.dataset.playerId);
        if (m) store.commitMutation(() => { m.player = inp.value.trim(); }, "改设主");
      });
    });
    container.querySelectorAll("[data-buff-id]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const m = state.party.find((p) => p.id === sel.dataset.buffId);
        if (!m) return;
        const picked = rulesCfg.prologueBuffs.find((b) => b.id === sel.value);
        store.commitMutation(() => {
          const wasFull = m.hp === m.maxHp;
          m.prologueBuff = sel.value;
          if (picked && picked.defaultHp && !m.isCompanion) {
            m.maxHp = picked.defaultHp;
            m.hp = wasFull ? m.maxHp : Math.min(m.hp, m.maxHp);
          }
        }, "改专精");
      });
    });
    container.querySelectorAll("[data-remove-member]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.removeMember;
        store.commitMutation((st) => {
          st.party = st.party.filter((p) => p.id !== id);
        }, "移除成员");
      });
    });

    // 4. HP、SAN 与濒死豁免
    container.querySelectorAll("[data-hp-delta]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [id, dStr] = btn.dataset.hpDelta.split(":");
        const delta = Number(dStr);
        store.commitMutation((st) => {
          const m = st.party.find((p) => p.id === id);
          if (!m) return;
          m.hp = Math.max(0, Math.min(m.maxHp, m.hp + delta));
          if (m.hp > 0) m.deathSaves = { success: 0, fail: 0 };
        }, "改HP");
      });
    });

    container.querySelectorAll("[data-member-san]").forEach((pip) => {
      pip.addEventListener("click", () => {
        const id = pip.dataset.memberSan;
        const val = Number(pip.dataset.sanVal);
        store.commitMutation((st) => {
          const m = st.party.find((p) => p.id === id);
          if (m) m.san = val;
        }, "改SAN");
      });
    });

    container.querySelectorAll("[data-san-zero]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.sanZero;
        store.commitMutation((st) => {
          const m = st.party.find((p) => p.id === id);
          if (m) m.san = 0;
        }, "SAN归零");
      });
    });

    container.querySelectorAll("[data-ds]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [id, kind] = btn.dataset.ds.split(":");
        store.commitMutation((st) => {
          const m = st.party.find((p) => p.id === id);
          if (!m) return;
          m.deathSaves = m.deathSaves || { success: 0, fail: 0 };
          if (kind === "s") {
            m.deathSaves.success = Math.min(3, m.deathSaves.success + 1);
            if (m.deathSaves.success >= 3) {
              m.hp = 1;
              m.deathSaves = { success: 0, fail: 0 };
            }
          } else if (kind === "f") {
            m.deathSaves.fail = Math.min(3, m.deathSaves.fail + 1);
          } else {
            m.deathSaves = { success: 0, fail: 0 };
          }
        }, "豁免记录");
      });
    });

    // 5. Buff 移除与添加弹窗
    container.querySelectorAll("[data-remove-buff]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const [mId, bIdxStr] = chip.dataset.removeBuff.split(":");
        const bIdx = Number(bIdxStr);
        store.commitMutation((st) => {
          const m = st.party.find((p) => p.id === mId);
          if (m && Array.isArray(m.buffs)) {
            m.buffs.splice(bIdx, 1);
          }
        }, "移除Buff");
      });
    });

    container.querySelectorAll("[data-open-buff-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeBuffMemberId = btn.dataset.openBuffModal;
        renderBuffEditorModal();
      });
    });

    // 6. 头像裁剪与网点工作坊
    container.querySelectorAll("[data-edit-avatar]").forEach((el) => {
      el.addEventListener("click", () => {
        store.getUi().editingAvatarMemberId = el.dataset.editAvatar;
        renderAvatarStudioModal();
      });
    });

    // 7. 单格装备槽弹窗
    container.querySelectorAll("[data-slot-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [memberId, sIdx] = btn.dataset.slotEdit.split(":");
        activeSlotEditor = { memberId, slotIdx: Number(sIdx) };
        renderSlotEditorModal();
      });
    });

    // 8. 罗明【澄明之眼】
    container.querySelector("#btn-luoming-eye")?.addEventListener("click", () => {
      activeClairvoyanceModal = true;
      renderClairvoyanceModal();
    });
  }

  /**
   * 调查员实时状态 / Buff 添加弹窗（支持模组预设下拉 + 「自定义自填」选项）
   */
  function renderBuffEditorModal() {
    const store = window.FantaSandbox.modules.store;
    const rulesCfg = window.FantaSandbox.config.rules;
    const state = store.getState();
    const backdrop = document.getElementById("slot-modal-backdrop");
    if (!state || !backdrop || !activeBuffMemberId) {
      backdrop?.classList.add("hidden");
      return;
    }

    const member = state.party.find((m) => m.id === activeBuffMemberId);
    if (!member) {
      backdrop.classList.add("hidden");
      return;
    }

    const presets = rulesCfg.presetStatusBuffs || [];
    const presetOptionsHtml = [
      ...presets.map(
        (p, idx) => `<option value="preset:${idx}">${p.kind === "debuff" ? "▼减益 · " : p.kind === "buff" ? "▲增益 · " : "●状态 · "}${p.label}</option>`
      ),
      `<option value="custom">✎ 自定义自填...</option>`
    ].join("");

    backdrop.classList.remove("hidden");
    backdrop.innerHTML = `
      <div class="modal-window" style="width:420px;">
        <div class="y2k-sec-head">
          <span>🔖 添加状态 / Buff // ${member.name || "未命名角色"}</span>
          <button class="y2k-btn" id="close-buff-modal">✕</button>
        </div>
        <div class="y2k-sec-body">
          <div class="dm-field-row">
            <label class="dm-field-label">选择预设状态或切换至「自定义自填」：</label>
            <select class="y2k-select" id="buff-select-mode" style="width:100%;">
              ${presetOptionsHtml}
            </select>
          </div>

          <div id="buff-custom-area" style="display:none;padding:8px;border:1px solid var(--border-mid);background:var(--bg-panel-alt);margin-bottom:8px;">
            <div class="dm-field-row">
              <label class="dm-field-label">自定义状态简短标记（显示在角色卡与导出图上）：</label>
              <input type="text" class="y2k-input" id="buff-custom-text" placeholder="如：中毒 / 护盾 / 振奋" maxlength="10" style="width:100%;" />
            </div>
            <div class="dm-field-row" style="margin-bottom:0;">
              <label class="dm-field-label">状态角标配色：</label>
              <select class="y2k-select" id="buff-custom-kind" style="width:100%;">
                <option value="debuff">警示红（负面异常 / 减益）</option>
                <option value="buff">高亮蓝/绿（正面增益 / 强化）</option>
                <option value="neutral">中性灰框（普通标记）</option>
              </select>
            </div>
          </div>

          <div style="display:flex;justify-content:flex-end;gap:6px;">
            <button class="y2k-btn primary" id="btn-confirm-add-buff">✅ 添加状态</button>
          </div>
        </div>
      </div>
    `;

    const close = () => {
      activeBuffMemberId = null;
      backdrop.classList.add("hidden");
    };

    const modeSel = backdrop.querySelector("#buff-select-mode");
    const customArea = backdrop.querySelector("#buff-custom-area");
    const customInput = backdrop.querySelector("#buff-custom-text");

    modeSel?.addEventListener("change", () => {
      const isCustom = modeSel.value === "custom";
      if (customArea) customArea.style.display = isCustom ? "block" : "none";
      if (isCustom) customInput?.focus();
    });

    backdrop.querySelector("#close-buff-modal")?.addEventListener("click", close);

    const submitBuff = () => {
      const val = modeSel?.value || "";
      let label = "";
      let kind = "debuff";
      if (val === "custom") {
        label = (customInput?.value || "").trim();
        kind = backdrop.querySelector("#buff-custom-kind")?.value || "debuff";
        if (!label) {
          customInput?.focus();
          return;
        }
      } else if (val.startsWith("preset:")) {
        const p = presets[Number(val.split(":")[1])];
        if (p) {
          label = p.label;
          kind = p.kind;
        }
      }
      if (!label) return;

      store.commitMutation((st) => {
        const target = st.party.find((m) => m.id === member.id);
        if (!target) return;
        target.buffs = Array.isArray(target.buffs) ? target.buffs : [];
        if (!target.buffs.some((b) => b.label === label)) {
          target.buffs.push({ label, kind });
        }
      }, "添加状态Buff");
      close();
    };

    backdrop.querySelector("#btn-confirm-add-buff")?.addEventListener("click", submitBuff);
    customInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submitBuff();
    });
  }

  /**
   * 调查员肖像【交互式裁剪框 + 二值化网点印制器】弹窗（完美支持全身立绘拖拽缩放截头）
   */
  async function renderAvatarStudioModal() {
    const store = window.FantaSandbox.modules.store;
    const avatarMod = window.FantaSandbox.modules.avatarHalftone;
    const partyCfg = window.FantaSandbox.config.party;
    const state = store.getState();
    const ui = store.getUi();
    const backdrop = document.getElementById("avatar-modal-backdrop");
    if (!state || !backdrop) return;

    const member = state.party.find((m) => m.id === ui.editingAvatarMemberId);
    if (!member) {
      backdrop.classList.add("hidden");
      return;
    }
    backdrop.classList.remove("hidden");

    const draft = {
      sourceDataUrl: member.avatar?.sourceDataUrl || avatarMod.svgStringToDataUrl(partyCfg.luomingBuiltInSvg),
      processedDataUrl: member.avatar?.processedDataUrl || "",
      color: member.avatar?.color || "#1B4696",
      mode: member.avatar?.mode || "bayer4",
      threshold: member.avatar?.threshold ?? 128,
      contrast: member.avatar?.contrast ?? 1.22,
      edgeStrength: member.avatar?.edgeStrength ?? 0.65,
      cropZoom: member.avatar?.cropZoom ?? 1,
      cropPanX: member.avatar?.cropPanX ?? 0,
      cropPanY: member.avatar?.cropPanY ?? 0
    };

    let loadedSourceImg = null;
    try {
      loadedSourceImg = await avatarMod.loadImage(draft.sourceDataUrl);
    } catch (e) {
      console.warn("头像源图加载失败:", e);
    }

    const paletteBtns = partyCfg.avatarPalettes
      .map(
        (p) => `
          <button class="y2k-btn" data-preset-hex="${p.hex}" style="border-left:10px solid ${p.hex};">
            ${p.label}
          </button>
        `
      )
      .join("");

    backdrop.innerHTML = `
      <div class="modal-window" style="width:700px;">
        <div class="y2k-sec-head">
          <span>✂ 调查员头像裁剪与二值网点工作坊 // ${member.name || "未命名角色"}</span>
          <button class="y2k-btn" id="close-avatar-modal">✕ 关闭</button>
        </div>
        <div class="y2k-sec-body">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:12px;">
            <!-- 左窗：社交软件式原图拖拽/滚轮缩放裁剪框 (160×160) -->
            <div style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px;border:1px solid var(--border-strong);background:var(--bg-panel-alt);">
              <div style="font-weight:700;font-size:11.5px;">① 原图裁剪框（拖拽移位 · 滚轮缩放）</div>
              <div class="avatar-cropper-stage" id="cropper-stage">
                <canvas id="cropper-raw-canvas" width="160" height="160"></canvas>
                <div class="cropper-grid-guide"></div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;width:164px;">
                <span style="font-size:11px;white-space:nowrap;">缩放 <b id="lbl-crop-zoom">${Number(draft.cropZoom).toFixed(1)}x</b></span>
                <input type="range" id="avatar-crop-zoom" min="60" max="500" value="${Math.round(draft.cropZoom * 100)}" style="flex:1;"/>
                <button class="tiny-btn" id="btn-reset-crop" title="复位居中" style="width:22px;height:20px;">↺</button>
              </div>
              <label class="y2k-btn primary" style="width:164px;cursor:pointer;">
                📤 选择本地立绘 / 头像
                <input type="file" id="avatar-file-input" accept="image/*" style="display:none;"/>
              </label>
            </div>

            <!-- 右窗：固态 80×80 二值位图严格 2× 整数放大预览 (160×160) -->
            <div style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px;border:1px solid var(--border-strong);background:var(--bg-panel-alt);">
              <div style="font-weight:700;font-size:11.5px;">② 二值化位图预览 (保存后全页面一致)</div>
              <div style="box-sizing:content-box;width:160px;height:160px;border:2px solid var(--border-strong);background:#eef2f8;">
                <canvas id="avatar-live-canvas" width="160" height="160" style="width:160px;height:160px;image-rendering:pixelated;display:block;"></canvas>
              </div>
              <div style="font-size:11px;color:var(--fg-secondary);text-align:center;">
                直接生成 80×80 固态位图，卡片与导出图 1:1 呈现
              </div>
            </div>
          </div>

          <!-- 下半区：专色指定与网点参数 -->
          <div style="display:grid;grid-template-columns:1.1fr 1fr;gap:14px;align-items:start;">
            <div>
              <label class="dm-field-label">专属网点主色：</label>
              <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px;">
                ${paletteBtns}
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span>自由取色：</span>
                <input type="color" id="avatar-custom-color" value="${draft.color}" style="width:42px;height:25px;padding:0;cursor:pointer;"/>
                <input type="text" class="y2k-input" id="avatar-hex-text" value="${draft.color}" placeholder="#1B4696" style="width:88px;"/>
              </div>
            </div>

            <div>
              <div class="dm-field-row">
                <label class="dm-field-label">网点风格：</label>
                <select class="y2k-select" id="avatar-dither-mode" style="width:100%;">
                  <option value="bayer4" ${draft.mode === "bayer4" ? "selected" : ""}>4×4 交织漫画网点</option>
                  <option value="halftone45" ${draft.mode === "halftone45" ? "selected" : ""}>45° 斜向圆点网屏</option>
                  <option value="bayer2" ${draft.mode === "bayer2" ? "selected" : ""}>2×2 粗颗粒复古网点</option>
                </select>
              </div>

              <div class="dm-field-row">
                <label class="dm-field-label">明暗阈值 (<span id="lbl-thresh">${draft.threshold}</span>) ｜ 轮廓线 (<span id="lbl-edge">${Math.round(draft.edgeStrength * 100)}%</span>)：</label>
                <div style="display:flex;gap:8px;">
                  <input type="range" id="avatar-thresh" min="70" max="190" value="${draft.threshold}" style="flex:1;"/>
                  <input type="range" id="avatar-edge" min="0" max="100" value="${Math.round(draft.edgeStrength * 100)}" style="flex:1;"/>
                </div>
              </div>
            </div>
          </div>

          <div style="display:flex;justify-content:flex-end;margin-top:10px;border-top:1px solid var(--border-subtle);padding-top:10px;">
            <button class="y2k-btn danger" id="btn-save-avatar">✅ 应用并保存头像</button>
          </div>
        </div>
      </div>
    `;

    const rawCanvas = backdrop.querySelector("#cropper-raw-canvas");
    const previewCanvas = backdrop.querySelector("#avatar-live-canvas");
    const zoomInput = backdrop.querySelector("#avatar-crop-zoom");
    const zoomLabel = backdrop.querySelector("#lbl-crop-zoom");
    let halftonePending = false;

    const syncCropAndRender = () => {
      if (!loadedSourceImg) return;
      const clamped = avatarMod.drawCroppedRawToCanvas(rawCanvas, loadedSourceImg, draft);
      draft.cropPanX = clamped.panX;
      draft.cropPanY = clamped.panY;

      if (!halftonePending) {
        halftonePending = true;
        requestAnimationFrame(() => {
          halftonePending = false;
          if (!loadedSourceImg) return;
          draft.processedDataUrl = avatarMod.processImageToHalftone(
            loadedSourceImg,
            draft,
            previewCanvas
          );
        });
      }
    };

    syncCropAndRender();

    // 裁剪框鼠标拖拽平移 + 滚轮缩放
    const cropperStage = backdrop.querySelector("#cropper-stage");
    let isCropDragging = false;
    let cropLastPt = { x: 0, y: 0 };

    const onMoveCrop = (e) => {
      if (!isCropDragging || !loadedSourceImg) return;
      draft.cropPanX += e.clientX - cropLastPt.x;
      draft.cropPanY += e.clientY - cropLastPt.y;
      cropLastPt = { x: e.clientX, y: e.clientY };
      syncCropAndRender();
    };
    const onUpCrop = () => {
      isCropDragging = false;
    };

    cropperStage?.addEventListener("mousedown", (e) => {
      e.preventDefault();
      isCropDragging = true;
      cropLastPt = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener("mousemove", onMoveCrop);
    window.addEventListener("mouseup", onUpCrop);

    cropperStage?.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        draft.cropZoom = Math.max(0.6, Math.min(5, draft.cropZoom * factor));
        if (zoomInput) zoomInput.value = String(Math.round(draft.cropZoom * 100));
        if (zoomLabel) zoomLabel.textContent = `${draft.cropZoom.toFixed(1)}x`;
        syncCropAndRender();
      },
      { passive: false }
    );

    zoomInput?.addEventListener("input", (e) => {
      draft.cropZoom = Number(e.target.value) / 100;
      if (zoomLabel) zoomLabel.textContent = `${draft.cropZoom.toFixed(1)}x`;
      syncCropAndRender();
    });

    backdrop.querySelector("#btn-reset-crop")?.addEventListener("click", () => {
      draft.cropZoom = 1;
      draft.cropPanX = 0;
      draft.cropPanY = 0;
      if (zoomInput) zoomInput.value = "100";
      if (zoomLabel) zoomLabel.textContent = "1.0x";
      syncCropAndRender();
    });

    const cleanupAndClose = () => {
      window.removeEventListener("mousemove", onMoveCrop);
      window.removeEventListener("mouseup", onUpCrop);
      ui.editingAvatarMemberId = null;
      backdrop.classList.add("hidden");
    };

    backdrop.querySelector("#close-avatar-modal")?.addEventListener("click", cleanupAndClose);

    backdrop.querySelector("#avatar-file-input")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        draft.sourceDataUrl = reader.result;
        loadedSourceImg = await avatarMod.loadImage(draft.sourceDataUrl);
        // 若检测到竖向全身立绘（高宽比 > 1.3），在 cover 基准上微放 1.25x 并自动将自上而下 18% 处（人脸中心）对准取景框正中
        const sw = loadedSourceImg.naturalWidth || 160;
        const sh = loadedSourceImg.naturalHeight || 160;
        if (sh / sw > 1.3) {
          draft.cropZoom = 1.25;
          const dhWork = sh * Math.max(avatarMod.WORK_SIZE / sw, avatarMod.WORK_SIZE / sh) * draft.cropZoom;
          draft.cropPanX = 0;
          draft.cropPanY = (0.5 - 0.18) * dhWork;
        } else {
          draft.cropZoom = 1;
          draft.cropPanX = 0;
          draft.cropPanY = 0;
        }
        if (zoomInput) zoomInput.value = String(Math.round(draft.cropZoom * 100));
        if (zoomLabel) zoomLabel.textContent = `${draft.cropZoom.toFixed(1)}x`;
        syncCropAndRender();
      };
      reader.readAsDataURL(file);
    });

    backdrop.querySelectorAll("[data-preset-hex]").forEach((btn) => {
      btn.addEventListener("click", () => {
        draft.color = btn.dataset.presetHex;
        backdrop.querySelector("#avatar-custom-color").value = draft.color;
        backdrop.querySelector("#avatar-hex-text").value = draft.color;
        syncCropAndRender();
      });
    });

    backdrop.querySelector("#avatar-custom-color")?.addEventListener("input", (e) => {
      draft.color = e.target.value;
      backdrop.querySelector("#avatar-hex-text").value = draft.color;
      syncCropAndRender();
    });

    backdrop.querySelector("#avatar-hex-text")?.addEventListener("change", (e) => {
      const v = e.target.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(v)) {
        draft.color = v;
        backdrop.querySelector("#avatar-custom-color").value = v;
        syncCropAndRender();
      }
    });

    backdrop.querySelector("#avatar-dither-mode")?.addEventListener("change", (e) => {
      draft.mode = e.target.value;
      syncCropAndRender();
    });

    backdrop.querySelector("#avatar-thresh")?.addEventListener("input", (e) => {
      draft.threshold = Number(e.target.value);
      backdrop.querySelector("#lbl-thresh").textContent = draft.threshold;
      syncCropAndRender();
    });

    backdrop.querySelector("#avatar-edge")?.addEventListener("input", (e) => {
      draft.edgeStrength = Number(e.target.value) / 100;
      backdrop.querySelector("#lbl-edge").textContent = `${e.target.value}%`;
      syncCropAndRender();
    });

    backdrop.querySelector("#btn-save-avatar")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        const target = st.party.find((m) => m.id === member.id);
        if (target) {
          target.avatar = Object.assign({}, draft, { bitmapSize: 80 });
        }
      }, "保存头像");
      cleanupAndClose();
    });
  }

  /**
   * 个人装备槽编辑弹窗（精简无赘余）
   */
  function renderSlotEditorModal() {
    const store = window.FantaSandbox.modules.store;
    const rulesCfg = window.FantaSandbox.config.rules;
    const state = store.getState();
    const backdrop = document.getElementById("slot-modal-backdrop");
    if (!state || !backdrop || !activeSlotEditor) {
      backdrop?.classList.add("hidden");
      return;
    }

    const member = state.party.find((m) => m.id === activeSlotEditor.memberId);
    if (!member) {
      backdrop.classList.add("hidden");
      return;
    }

    const sIdx = activeSlotEditor.slotIdx;
    const currentItemId = member.equipments?.[sIdx] || null;
    const currentItem = currentItemId ? rulesCfg.items[currentItemId] : null;

    const allItemOptions = [
      `<option value="">— 空 —</option>`,
      ...Object.values(rulesCfg.items)
        .filter((it) => !it.lockedSlot || it.id === currentItemId)
        .map(
          (it) =>
            `<option value="${it.id}" ${it.id === currentItemId ? "selected" : ""}>${it.isKey ? "🔑 " : "📦 "}${it.name}</option>`
        )
    ].join("");

    const transferTargets = state.party.filter(
      (p) => p.id !== member.id && (p.equipments || []).some((eq) => !eq)
    );

    backdrop.classList.remove("hidden");
    backdrop.innerHTML = `
      <div class="modal-window" style="width:430px;">
        <div class="y2k-sec-head">
          <span>🎒 装备槽 ${sIdx + 1}/3 // ${member.name || "未命名"}</span>
          <button class="y2k-btn" id="close-slot-modal">✕</button>
        </div>
        <div class="y2k-sec-body">
          ${
            currentItem
              ? `
                <div style="padding:8px;border:1px solid var(--border-strong);background:var(--bg-panel-alt);margin-bottom:10px;">
                  <div style="font-weight:700;font-size:13px;">${currentItem.name}</div>
                  <div style="font-size:11.5px;color:var(--fg-secondary);margin-top:3px;">${currentItem.desc}</div>
                  ${
                    !currentItem.lockedSlot
                      ? `
                        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
                          <button class="y2k-btn primary" id="btn-use-slot-item">✨ 使用</button>
                          <button class="y2k-btn danger" id="btn-drop-slot-item">🗑 丢弃</button>
                        </div>
                      `
                      : `<div style="margin-top:6px;font-size:11px;color:var(--accent-primary);">🔒 绑定信物</div>`
                  }
                </div>
              `
              : ""
          }

          ${
            !currentItem?.lockedSlot
              ? `
                <div class="dm-field-row">
                  <label class="dm-field-label">指定此格物品 / 钥匙：</label>
                  <select class="y2k-select" id="slot-assign-select" style="width:100%;">
                    ${allItemOptions}
                  </select>
                </div>
              `
              : ""
          }

          ${
            currentItem && !currentItem.lockedSlot && transferTargets.length
              ? `
                <div class="dm-field-row" style="margin-bottom:0;">
                  <label class="dm-field-label">转交队友：</label>
                  <div style="display:flex;gap:5px;">
                    <select class="y2k-select" id="slot-transfer-target" style="flex:1;">
                      ${transferTargets.map((t, ti) => `<option value="${t.id}">${t.name || `队员${ti + 1}`}</option>`).join("")}
                    </select>
                    <button class="y2k-btn" id="btn-transfer-item">⇄ 转交</button>
                  </div>
                </div>
              `
              : ""
          }
        </div>
      </div>
    `;

    const close = () => {
      activeSlotEditor = null;
      backdrop.classList.add("hidden");
    };

    backdrop.querySelector("#close-slot-modal")?.addEventListener("click", close);

    backdrop.querySelector("#slot-assign-select")?.addEventListener("change", (e) => {
      const val = e.target.value || null;
      store.commitMutation((st) => {
        const m = st.party.find((p) => p.id === member.id);
        if (m) m.equipments[sIdx] = val;
      }, "变更装备");
      close();
    });

    backdrop.querySelector("#btn-drop-slot-item")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        const m = st.party.find((p) => p.id === member.id);
        if (m) m.equipments[sIdx] = null;
      }, "丢弃道具");
      close();
    });

    backdrop.querySelector("#btn-use-slot-item")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        const m = st.party.find((p) => p.id === member.id);
        if (!m || !currentItem) return;
        if (currentItem.id === "item_chenpi_tea") {
          m.hp = Math.min(m.maxHp, m.hp + 3);
        } else if (currentItem.id === "item_cochineal") {
          m.hp = Math.min(m.maxHp, m.hp + 4);
        } else if (currentItem.id === "item_mint_tablet") {
          m.san = Math.min(m.maxSan, m.san + 1);
        } else if (currentItem.id === "item_blood_bookmark") {
          if (m.hp <= 0) {
            m.hp = 2;
            m.deathSaves = { success: 0, fail: 0 };
          } else {
            m.hp = Math.min(m.maxHp, m.hp + 2);
          }
        } else if (currentItem.id === "item_sunny_soda") {
          st.party.forEach((p) => { p.san = Math.min(p.maxSan, p.san + 2); });
        } else if (currentItem.id === "item_echo_conch" || currentItem.id === "item_quiet_card") {
          st.party.forEach((p) => { p.san = Math.min(p.maxSan, p.san + 1); });
        }
        if (!currentItem.isMasterKey) {
          m.equipments[sIdx] = null;
        }
      }, "使用道具");
      close();
    });

    backdrop.querySelector("#btn-transfer-item")?.addEventListener("click", () => {
      const targetId = backdrop.querySelector("#slot-transfer-target")?.value;
      if (!targetId) return;
      store.commitMutation((st) => {
        const fromM = st.party.find((p) => p.id === member.id);
        const toM = st.party.find((p) => p.id === targetId);
        if (!fromM || !toM) return;
        const emptyIdx = toM.equipments.findIndex((eq) => !eq);
        if (emptyIdx === -1) return;
        toM.equipments[emptyIdx] = fromM.equipments[sIdx];
        fromM.equipments[sIdx] = null;
      }, "转交物品");
      close();
    });
  }

  /**
   * 罗明专属【澄明之眼】弹窗（当面结果回显）
   */
  function renderClairvoyanceModal(lastPeekBanner = "") {
    const store = window.FantaSandbox.modules.store;
    const mapEng = window.FantaSandbox.modules.mapEngine;
    const monstersCfg = window.FantaSandbox.config.monsters;
    const state = store.getState();
    const backdrop = document.getElementById("slot-modal-backdrop");
    if (!state || !backdrop || !activeClairvoyanceModal) return;

    const luo = state.party.find((m) => m.isCompanion || m.prologueBuff === "clairvoyance");
    const curFl = store.getCurrentFloorObj();
    const curRm = store.getCurrentRoomObj();
    if (!luo || !curFl || !curRm) return;

    const curMob =
      curRm.monster && !curRm.monster.defeated
        ? monstersCfg[curRm.monster.monsterId]
        : null;

    const adjUnknownRooms = curFl.corridors
      .filter((c) => c.state !== "wall" && (c.from === curRm.id || c.to === curRm.id))
      .map((c) => {
        const otherId = c.from === curRm.id ? c.to : c.from;
        return curFl.rooms.find((r) => r.id === otherId);
      })
      .filter((r) => r && !r.visited && !r.intelRevealed);

    backdrop.classList.remove("hidden");
    backdrop.innerHTML = `
      <div class="modal-window" style="width:480px;">
        <div class="y2k-sec-head">
          <span>👁 罗明 · 澄明之眼 (SAN ${luo.san}/${luo.maxSan})</span>
          <button class="y2k-btn" id="close-eye-modal">✕</button>
        </div>
        <div class="y2k-sec-body">
          ${
            lastPeekBanner
              ? `<div style="padding:6px 8px;margin-bottom:8px;border:1px solid var(--accent-danger);background:var(--bg-panel-alt);font-weight:700;">${lastPeekBanner}</div>`
              : ""
          }
          <div style="padding:8px;border:1px solid var(--border-strong);background:var(--bg-panel-alt);margin-bottom:8px;">
            <div style="font-weight:700;margin-bottom:4px;">① 当前房间异常看破：</div>
            ${
              curMob
                ? `<div style="font-size:11.5px;color:var(--accent-primary);font-weight:700;">${curMob.clairvoyanceIntel}</div>`
                : `<div style="font-size:11.5px;color:var(--fg-muted);">当前房间无敌对异常。</div>`
            }
          </div>

          <div style="padding:8px;border:1px solid var(--border-strong);background:var(--bg-panel-alt);">
            <div style="font-weight:700;margin-bottom:4px;">② 隔墙透视未知邻房 (1d6 DC=3 SAN Check)：</div>
            <div style="font-size:11px;color:var(--fg-secondary);margin-bottom:6px;">
              均揭开邻房情报；若骰点 &lt;3 则罗明 SAN -1。
            </div>
            ${
              adjUnknownRooms.length && luo.san > 0
                ? adjUnknownRooms
                    .map(
                      (r) => `
                        <button class="y2k-btn primary" style="width:100%;margin-bottom:5px;" data-peek-room="${r.id}">
                          🎲 透视相邻未知房 [${r.id}]
                        </button>
                      `
                    )
                    .join("")
                : `<div style="font-size:11px;color:var(--fg-muted);">${luo.san <= 0 ? "罗明 SAN=0 暂时失效" : "四周无未探明的连通邻房"}</div>`
            }
          </div>
        </div>
      </div>
    `;

    backdrop.querySelector("#close-eye-modal")?.addEventListener("click", () => {
      activeClairvoyanceModal = false;
      backdrop.classList.add("hidden");
    });

    backdrop.querySelectorAll("[data-peek-room]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.peekRoom;
        const roll = mapEng.randInt(1, 6);
        let msg = "";
        store.commitMutation((st) => {
          const lm = st.party.find((m) => m.id === luo.id);
          const found = store.findRoomGlobally(targetId);
          if (!lm || !found) return;
          found.room.intelRevealed = true;
          if (roll >= 3) {
            msg = `🎯 1d6 = ${roll} (≥3 无损成功)！揭开 [${targetId}] 为【${found.room.name}】。`;
          } else {
            lm.san = Math.max(0, lm.san - 1);
            msg = `⚠ 1d6 = ${roll} (<3 反噬)！揭开 [${targetId}] 为【${found.room.name}】，罗明 SAN -1。`;
          }
        }, "澄明之眼透视");
        renderClairvoyanceModal(msg);
      });
    });
  }

  return {
    renderPartyDock,
    renderAvatarStudioModal
  };
})();
