/**
 * 【左侧团队进度面板 + 快捷多面/自定义骰子工具模块 v2.2】
 * - 为读书卷经验、强制指令（一键重置回 3/3）、6F检索、升降梯解锁、公共档案袋全部补齐重置按钮
 * - 集成 1d6/优势/劣势 模组检定盘 + 预设多面骰 (d2~d100) + 自定义 NdM+K 骰盘
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.modules.toolsAndDice = (function () {
  const diceCfg = {
    modifier: 0,
    dc: 4,
    customCount: "",
    customSides: "",
    customMod: ""
  };

  function rollCheck(mode) {
    const store = window.FantaSandbox.modules.store;
    const mapEng = window.FantaSandbox.modules.mapEngine;

    const r1 = mapEng.randInt(1, 6);
    const r2 = mapEng.randInt(1, 6);
    let raw = r1;
    let formula = `1d6[${r1}]`;

    if (mode === "adv") {
      raw = Math.max(r1, r2);
      formula = `优势(${r1},${r2}→${raw})`;
    } else if (mode === "dis") {
      raw = Math.min(r1, r2);
      formula = `劣势(${r1},${r2}→${raw})`;
    }

    const mod = Number(diceCfg.modifier) || 0;
    const dc = Number(diceCfg.dc) || 4;
    const finalVal = raw + mod;

    let tag = "";
    let status = "normal";
    if (raw === 6) {
      tag = "★大成功";
      status = "crit";
    } else if (raw === 1) {
      tag = "✖大失败";
      status = "fumble";
    } else if (finalVal >= dc) {
      tag = "✔通过";
      status = "pass";
    } else {
      tag = "✘失败";
      status = "fail";
    }

    const modStr = mod > 0 ? `+${mod}` : mod < 0 ? `${mod}` : "";
    store.getUi().lastDiceResult = {
      kind: "check",
      formula: `${formula}${modStr}`,
      finalVal,
      dc,
      tag,
      status
    };

    store.notify("dice_rolled");
  }

  function rollCustomPoly(count, sides, mod = 0) {
    const store = window.FantaSandbox.modules.store;
    const mapEng = window.FantaSandbox.modules.mapEngine;

    const n = Math.max(1, Math.min(50, Math.floor(Number(count) || 1)));
    const s = Math.max(2, Math.min(1000, Math.floor(Number(sides) || 6)));
    const m = Math.floor(Number(mod) || 0);

    const rolls = [];
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = mapEng.randInt(1, s);
      rolls.push(v);
      sum += v;
    }
    const total = sum + m;
    const modStr = m > 0 ? `+${m}` : m < 0 ? `${m}` : "";
    const detail = rolls.length <= 8 ? `[${rolls.join(",")}]` : `[共${rolls.length}颗]`;

    store.getUi().lastDiceResult = {
      kind: "poly",
      formula: `${n}d${s}${modStr} ${detail}`,
      finalVal: total,
      tag: `总计 ${total}`,
      status: "poly"
    };

    store.notify("dice_rolled");
  }

  function renderLeftSidebar() {
    const store = window.FantaSandbox.modules.store;
    const loreCfg = window.FantaSandbox.config.lore;
    const state = store.getState();
    const ui = store.getUi();
    const container = document.getElementById("left-sidebar");
    if (!state || !container) return;

    const res = state.globalResources;
    const lvInfo = store.computeScrollLevelInfo(res.scrollExp || 0);

    const expPipsHtml = [];
    for (let i = 1; i <= 15; i++) {
      expPipsHtml.push(
        `<span class="exp-pip ${i <= res.scrollExp ? "filled" : ""} ${i % 3 === 0 ? "milestone" : ""}" title="${i} EXP"></span>`
      );
    }

    const diariesHtml = loreCfg.diaries
      .map((d, idx) => {
        const has = res.diaries.includes(d.id);
        return `
          <div class="collect-chip ${has ? "collected" : ""}" data-toggle-diary="${d.id}" title="${d.title}（点击切换已收/未收）">
            手记${idx + 1}
          </div>
        `;
      })
      .join("");

    const shardsHtml = loreCfg.shards
      .map((s, idx) => {
        const has = res.shards.includes(s.id);
        return `
          <div class="collect-chip ${has ? "collected" : ""}" data-toggle-shard="${s.id}" title="${s.title}（点击切换已收/未收）">
            残页${idx + 1}
          </div>
        `;
      })
      .join("");

    const dRes = ui.lastDiceResult;
    const resColor =
      !dRes
        ? "var(--fg-muted)"
        : dRes.status === "crit" || dRes.status === "pass"
        ? "var(--accent-ok)"
        : dRes.status === "fumble" || dRes.status === "fail"
        ? "var(--accent-danger)"
        : "var(--accent-primary)";

    const polySides = [2, 3, 4, 6, 8, 10, 12, 20, 100];

    const unlockedElevs = state.dungeon.floors
      .filter((fl) => fl.floor === 1 || fl.anchored || (fl.floor === 6 && lvInfo.level >= 4))
      .map((fl) => fl.floor);

    container.innerHTML = `
      <!-- 1. 《闻知读书卷》权限面板 -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>📜 《闻知读书卷》 Lv.${lvInfo.level}</span>
          <button class="y2k-btn" id="exp-reset" style="padding:0 5px;font-size:10px;" title="经验清零重置回 Lv.1">↺ 重置</button>
        </div>
        <div class="y2k-sec-body">
          <div style="display:flex;justify-content:space-between;align-items:center;font-weight:700;">
            <span>${lvInfo.title}</span>
            <div style="display:flex;align-items:center;gap:4px;">
              <button class="tiny-btn" id="exp-minus">-</button>
              <span style="font-family:var(--font-mono);min-width:46px;text-align:center;">${res.scrollExp} EXP</span>
              <button class="tiny-btn" id="exp-plus">+</button>
            </div>
          </div>
          <div class="exp-pips">${expPipsHtml.join("")}</div>
          <div style="font-size:11px;color:var(--fg-secondary);line-height:1.35;">
            ${lvInfo.summary}
          </div>
        </div>
      </div>

      <!-- 2. 团队共享资源与升降梯 -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>⚡ 共享资源与升降梯</span>
        </div>
        <div class="y2k-sec-body">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;margin-bottom:6px;flex-wrap:wrap;">
            <span style="font-weight:700;">强制指令：</span>
            <div style="display:flex;align-items:center;gap:3px;">
              <label style="font-size:10.5px;display:flex;align-items:center;gap:2px;cursor:pointer;">
                <input type="checkbox" id="chk-unlimited-cmd" ${res.forceCommandInfinite ? "checked" : ""}/>无限
              </label>
              ${
                res.forceCommandInfinite
                  ? `<span style="font-weight:700;color:var(--accent-ok);padding:0 4px;">∞</span>`
                  : `
                    <button class="tiny-btn" id="cmd-minus" title="消耗1次">-</button>
                    <span style="font-weight:700;color:var(--accent-danger);min-width:26px;text-align:center;">${res.forceCommandCount}/${res.forceCommandMax}</span>
                    <button class="tiny-btn" id="cmd-plus" title="增加次数（超过上限时上限同步增加）">+</button>
                  `
              }
              <button class="y2k-btn" id="cmd-reset-three" style="padding:1px 5px;font-size:10px;" title="将强制指令当前值与上限一键重置回 3/3">↺ 重置3</button>
            </div>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-weight:700;" title="6F一阶段找原稿进度（满4点进二阶段）">6F原稿检索：</span>
            <div style="display:flex;align-items:center;gap:3px;">
              <button class="tiny-btn" id="boss-prog-minus">-</button>
              <span style="font-family:var(--font-mono);font-weight:700;min-width:28px;text-align:center;">${res.bossSearchProgress || 0}/4</span>
              <button class="tiny-btn" id="boss-prog-plus">+</button>
              <button class="y2k-btn" id="boss-prog-reset" style="padding:1px 5px;font-size:10px;" title="检索进度清零">↺ 0</button>
            </div>
          </div>

          <div style="border-top:1px dashed var(--border-subtle);padding-top:6px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <span style="font-size:10.5px;color:var(--fg-secondary);">🛗 升降梯直达：</span>
              <button class="y2k-btn" id="elev-reset-all" style="padding:0 5px;font-size:10px;" title="重置全部楼层锚定与电梯停靠状态">↺ 重置锚定</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:4px;">
              ${[6, 5, 4, 3, 2, 1]
                .map((f) => {
                  const unlocked = unlockedElevs.includes(f);
                  return `<button class="y2k-btn ${unlocked ? "primary" : ""}" style="padding:2px 6px;font-size:11px;" data-ride-elev="${f}">${f}F${unlocked ? "✓" : ""}</button>`;
                })
                .join("")}
            </div>
          </div>
        </div>
      </div>

      <!-- 3. 快捷检定与多面自定义骰盘 -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>🎲 骰子工具</span>
          <span>1d6检定 &amp; 多面骰</span>
        </div>
        <div class="y2k-sec-body">
          <div style="display:flex;gap:4px;margin-bottom:5px;align-items:center;">
            <span style="font-size:11px;">补正</span>
            <select class="y2k-select" id="dice-mod-sel" style="flex:1;padding:1px 3px;">
              ${[-2, -1, 0, 1, 2, 3]
                .map((m) => `<option value="${m}" ${diceCfg.modifier === m ? "selected" : ""}>${m >= 0 ? "+" + m : m}</option>`)
                .join("")}
            </select>
            <span style="font-size:11px;">DC</span>
            <select class="y2k-select" id="dice-dc-sel" style="flex:1;padding:1px 3px;">
              ${[2, 3, 4, 5, 6]
                .map((d) => `<option value="${d}" ${diceCfg.dc === d ? "selected" : ""}>${d}</option>`)
                .join("")}
            </select>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px;margin-bottom:7px;">
            <button class="y2k-btn primary" data-roll-mode="normal">🎲 1d6</button>
            <button class="y2k-btn" data-roll-mode="adv">▲ 优势</button>
            <button class="y2k-btn" data-roll-mode="dis">▼ 劣势</button>
          </div>

          <div style="border-top:1px dashed var(--border-subtle);padding-top:6px;margin-bottom:6px;">
            <div style="font-size:10.5px;color:var(--fg-secondary);margin-bottom:4px;">快速多面骰：</div>
            <div class="preset-dice-grid">
              ${polySides
                .map((s) => `<button class="y2k-btn" style="padding:2px 4px;font-size:11px;" data-poly-sides="${s}">1d${s}</button>`)
                .join("")}
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:3px;">
            <input type="number" class="y2k-input" id="custom-dice-n" value="${diceCfg.customCount}" placeholder="1" min="1" max="50" style="width:38px;text-align:center;padding:2px;"/>
            <span style="font-weight:700;font-family:var(--font-mono);">d</span>
            <input type="number" class="y2k-input" id="custom-dice-s" value="${diceCfg.customSides}" placeholder="面数" min="2" max="1000" style="width:52px;text-align:center;padding:2px;"/>
            <span style="font-weight:700;font-family:var(--font-mono);">+</span>
            <input type="number" class="y2k-input" id="custom-dice-m" value="${diceCfg.customMod}" placeholder="0" min="-99" max="99" style="width:38px;text-align:center;padding:2px;"/>
            <button class="y2k-btn primary" id="btn-roll-custom" style="flex:1;padding:2px 5px;">投掷</button>
          </div>

          <div class="dice-result-banner" style="color:${resColor};">
            ${
              dRes
                ? dRes.kind === "check"
                  ? `${dRes.formula} = <span style="font-size:15px;">${dRes.finalVal}</span> (DC${dRes.dc}) ${dRes.tag}`
                  : `${dRes.formula} ➔ <span style="font-size:15px;">${dRes.finalVal}</span>`
                : `<span style="font-size:11px;">点击上方检定或输入自定义骰面</span>`
            }
          </div>
        </div>
      </div>

      <!-- 4. 公共档案收集进度 -->
      <div class="y2k-section">
        <div class="y2k-sec-head">
          <span>📂 公共档案 (${res.diaries.length}/5 ｜ ${res.shards.length}/4)</span>
          <button class="y2k-btn" id="archive-reset-all" style="padding:0 5px;font-size:10px;" title="清空全部已收录手记与残页">↺ 重置</button>
        </div>
        <div class="y2k-sec-body">
          <div style="font-size:11px;font-weight:700;">程爱黑屋手记（点击单格可切换）：</div>
          <div class="collect-grid">${diariesHtml}</div>
          <div style="font-size:11px;font-weight:700;margin-top:6px;">二十一世纪怪谈目录残页：</div>
          <div class="collect-grid" style="grid-template-columns:repeat(4,1fr);">${shardsHtml}</div>
        </div>
      </div>
    `;

    // ================= 绑定交互 =================
    container.querySelector("#exp-reset")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.scrollExp = 0;
      }, "重置EXP");
    });
    container.querySelector("#exp-minus")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - 1);
      }, "EXP-1");
    });
    container.querySelector("#exp-plus")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.scrollExp = (st.globalResources.scrollExp || 0) + 1;
      }, "EXP+1");
    });

    container.querySelector("#chk-unlimited-cmd")?.addEventListener("change", (e) => {
      store.commitMutation((st) => {
        st.globalResources.forceCommandInfinite = e.target.checked;
      }, "切换无限指令");
    });
    container.querySelector("#cmd-minus")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.forceCommandCount = Math.max(0, st.globalResources.forceCommandCount - 1);
      }, "消耗指令");
    });
    container.querySelector("#cmd-plus")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.forceCommandCount += 1;
        st.globalResources.forceCommandMax = Math.max(
          st.globalResources.forceCommandMax,
          st.globalResources.forceCommandCount
        );
      }, "增加指令");
    });
    container.querySelector("#cmd-reset-three")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.forceCommandInfinite = false;
        st.globalResources.forceCommandCount = 3;
        st.globalResources.forceCommandMax = 3;
      }, "重置强制指令为3/3");
    });

    container.querySelector("#boss-prog-minus")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.bossSearchProgress = Math.max(0, (st.globalResources.bossSearchProgress || 0) - 1);
      }, "检索-1");
    });
    container.querySelector("#boss-prog-plus")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.bossSearchProgress = Math.min(4, (st.globalResources.bossSearchProgress || 0) + 1);
      }, "检索+1");
    });
    container.querySelector("#boss-prog-reset")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.globalResources.bossSearchProgress = 0;
      }, "重置检索进度");
    });

    container.querySelector("#elev-reset-all")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.dungeon.floors.forEach((fl) => {
          fl.anchored = fl.floor === 1 || !!fl.fixedLayout;
        });
      }, "重置全馆锚定");
    });

    container.querySelectorAll("[data-ride-elev]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = Number(btn.dataset.rideElev);
        const fl = store.getFloorObj(f);
        if (!fl) return;
        const target =
          fl.rooms.find((r) => r.role === "guide_desk") ||
          fl.rooms.find((r) => r.role === "entry") ||
          fl.rooms[0];
        store.commitMutation(() => {
          fl.anchored = true;
        }, "升降梯抵达");
        store.movePartyToRoom(f, target.id, { advanceRound: false });
      });
    });

    container.querySelector("#dice-mod-sel")?.addEventListener("change", (e) => {
      diceCfg.modifier = Number(e.target.value);
    });
    container.querySelector("#dice-dc-sel")?.addEventListener("change", (e) => {
      diceCfg.dc = Number(e.target.value);
    });
    container.querySelectorAll("[data-roll-mode]").forEach((btn) => {
      btn.addEventListener("click", () => rollCheck(btn.dataset.rollMode));
    });

    container.querySelectorAll("[data-poly-sides]").forEach((btn) => {
      btn.addEventListener("click", () => {
        rollCustomPoly(1, Number(btn.dataset.polySides), 0);
      });
    });

    const inpN = container.querySelector("#custom-dice-n");
    const inpS = container.querySelector("#custom-dice-s");
    const inpM = container.querySelector("#custom-dice-m");
    inpN?.addEventListener("input", () => { diceCfg.customCount = inpN.value; });
    inpS?.addEventListener("input", () => { diceCfg.customSides = inpS.value; });
    inpM?.addEventListener("input", () => { diceCfg.customMod = inpM.value; });

    const triggerCustom = () => {
      const n = inpN?.value ? Number(inpN.value) : 1;
      const s = inpS?.value ? Number(inpS.value) : 20;
      const m = inpM?.value ? Number(inpM.value) : 0;
      rollCustomPoly(n, s, m);
    };
    container.querySelector("#btn-roll-custom")?.addEventListener("click", triggerCustom);
    inpS?.addEventListener("keydown", (e) => { if (e.key === "Enter") triggerCustom(); });

    container.querySelector("#archive-reset-all")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        const total = st.globalResources.diaries.length + st.globalResources.shards.length;
        st.globalResources.diaries = [];
        st.globalResources.shards = [];
        st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - total);
      }, "重置公共档案袋");
    });

    container.querySelectorAll("[data-toggle-diary]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.toggleDiary;
        store.commitMutation((st) => {
          const arr = st.globalResources.diaries;
          const idx = arr.indexOf(id);
          if (idx === -1) {
            arr.push(id);
            st.globalResources.scrollExp = (st.globalResources.scrollExp || 0) + 1;
          } else {
            arr.splice(idx, 1);
            st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - 1);
          }
        }, "切换手记");
      });
    });

    container.querySelectorAll("[data-toggle-shard]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.toggleShard;
        store.commitMutation((st) => {
          const arr = st.globalResources.shards;
          const idx = arr.indexOf(id);
          if (idx === -1) {
            arr.push(id);
            st.globalResources.scrollExp = (st.globalResources.scrollExp || 0) + 1;
          } else {
            arr.splice(idx, 1);
            st.globalResources.scrollExp = Math.max(0, (st.globalResources.scrollExp || 0) - 1);
          }
        }, "切换残页");
      });
    });
  }

  return {
    renderLeftSidebar,
    rollCheck,
    rollCustomPoly
  };
})();
