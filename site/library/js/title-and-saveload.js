/**
 * 【标题启动画面与 1自动+3手动 存取档管理弹窗模块 v2.1】
 * 挂载点：#title-screen-overlay 与 #saveload-modal-backdrop
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.modules.titleAndSaveLoad = (function () {
  function renderTitleOverlay() {
    const store = window.FantaSandbox.modules.store;
    const ui = store.getUi();
    const overlay = document.getElementById("title-screen-overlay");
    if (!overlay) return;

    if (!ui.titleVisible) {
      overlay.classList.add("hidden");
      return;
    }
    overlay.classList.remove("hidden");

    const hasSave = store.hasAnySave();
    const halftone = window.FantaSandbox.modules.avatarHalftone;
    const partyCfg = window.FantaSandbox.config.party;
    const luomingRawUrl =
      halftone && partyCfg?.luomingBuiltInSvg
        ? halftone.svgStringToDataUrl(partyCfg.luomingBuiltInSvg)
        : "";

    const ribbonUnit = `<span class="inv">書海</span><span class="nor">迷蹤</span><span class="inv">聞知</span><span class="nor">圖書館</span>`;
    const ribbonHtml = ribbonUnit.repeat(12);

    overlay.innerHTML = `
      <div class="woh-top-ribbon" aria-hidden="true">
        <div class="woh-ribbon-track">${ribbonHtml}</div>
      </div>

      <div class="woh-corner-tape top-left" aria-hidden="true">
        聞知圖書館 <span class="tape-red">0F-6F</span> 書海迷蹤
      </div>
      <div class="woh-corner-tape bottom-right" aria-hidden="true">
        FANTAFORUM <span class="tape-red">ARCHIVE</span> 書海迷蹤
      </div>

      <header class="woh-title-cluster">
        <div class="woh-title-box">
          <span class="woh-glyph g-light shift-down">書</span>
          <span class="woh-glyph g-dark shift-up">海</span>
          <span class="woh-glyph g-light shift-up">迷</span>
          <span class="woh-glyph g-dark shift-down">蹤</span>
        </div>
        <div class="woh-subtitle-bar">
          <span>LABYRINTH OF LORE</span>
          <span class="woh-subtitle-tag">WENZHI LIB</span>
        </div>
      </header>

      <aside class="woh-left-console">
        <div class="woh-bubble-row">
          <div class="woh-speech-bubble">新情报？ // 入馆核验</div>
        </div>

        <div class="woh-monitor-strip">
          <div class="woh-monitor-cell">
            <img src="assets/thumb_arch_1bit.png" alt="闻知图书馆环形书架回廊" />
            <div class="woh-monitor-cap"><span>CAM-01</span><span>ROTUNDA</span></div>
          </div>
          <div class="woh-monitor-cell portrait-cell">
            <img id="title-luoming-1bit" src="${luomingRawUrl}" alt="罗明" />
            <div class="woh-monitor-cap"><span>OBS-06</span><span>罗明</span></div>
          </div>
        </div>

        <nav class="woh-menu-frame" aria-label="模组主菜单">
          <button class="woh-menu-item" id="title-btn-continue" ${hasSave ? "" : "disabled"}>
            <span class="m-en">CONTINUE</span>
            <span class="m-cn">继续${hasSave ? "" : `<span class="woh-menu-badge">无记录</span>`}</span>
          </button>
          <button class="woh-menu-item is-primary" id="title-btn-new-0f">
            <span class="m-en">NEW STORY</span>
            <span class="m-cn">开始新故事（0F表界）</span>
          </button>
          <button class="woh-menu-item" id="title-btn-new-5f">
            <span class="m-en">FAST DROP</span>
            <span class="m-cn">快速副本（5F里界）</span>
          </button>
          <label class="woh-menu-item" style="cursor:pointer;">
            <span class="m-en">IMPORT</span>
            <span class="m-cn">导入存档</span>
            <input type="file" id="title-import-json" accept=".json,application/json" style="display:none;" />
          </label>
        </nav>
      </aside>
    `;

    // 异步将罗明内置立绘转成高反差 1-bit 黑白有序网点（与《恐怖的世界》左侧监控窗同款像素风）
    if (halftone && luomingRawUrl) {
      halftone
        .renderFromSourceUrl(luomingRawUrl, {
          color: "#0A0D14",
          paperColor: "#F5F8FD",
          mode: "bayer4",
          threshold: 132,
          contrast: 1.35,
          edgeStrength: 0.78,
          cropZoom: 1.18,
          cropPanX: 0,
          cropPanY: 14
        })
        .then((ditheredUrl) => {
          const imgEl = overlay.querySelector("#title-luoming-1bit");
          if (imgEl && ditheredUrl) imgEl.src = ditheredUrl;
        })
        .catch(() => {});
    }

    overlay.querySelector("#title-btn-new-0f")?.addEventListener("click", () => {
      store.createNewCampaign({ startAt5F: false });
    });
    overlay.querySelector("#title-btn-new-5f")?.addEventListener("click", () => {
      store.createNewCampaign({ startAt5F: true });
    });
    overlay.querySelector("#title-btn-continue")?.addEventListener("click", () => {
      store.getUi().saveModalOpen = true;
      renderSaveLoadModal();
    });
    overlay.querySelector("#title-import-json")?.addEventListener("change", handleJsonFileUpload);
  }

  function renderSaveLoadModal() {
    const store = window.FantaSandbox.modules.store;
    const ui = store.getUi();
    const state = store.getState();
    const modal = document.getElementById("saveload-modal-backdrop");
    if (!modal) return;

    if (!ui.saveModalOpen) {
      modal.classList.add("hidden");
      return;
    }
    modal.classList.remove("hidden");

    const slots = store.readSlotMetaList();

    const slotsHtml = slots
      .map((slot) => {
        const m = slot.data?.meta;
        const summaryHtml = m
          ? `
            <div style="font-weight:700;color:var(--fg-primary);margin-bottom:2px;">${m.label}</div>
            <div style="font-size:11px;color:var(--fg-secondary);">R${m.round} ｜ ${m.scrollBadge} ｜ 小队 ${m.partyCount} 人 ｜ ${m.savedAt}</div>
          `
          : `<div style="color:var(--fg-muted);font-size:11.5px;">— 空槽位 —</div>`;

        return `
          <div style="border:1px solid var(--border-strong);background:var(--bg-panel-alt);padding:8px 10px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:10px;">
            <div style="min-width:0;flex:1;">
              <div style="font-family:var(--font-mono);font-size:11px;color:var(--accent-primary);font-weight:700;">
                ${slot.title}
              </div>
              ${summaryHtml}
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-shrink:0;">
              ${
                !slot.isAuto && state
                  ? `<input type="text" class="y2k-input slot-note-input" data-slot="${slot.slotIndex}" placeholder="输入存档备注" style="width:120px;" value="${m ? m.label : ""}" />
                     <button class="y2k-btn primary btn-save-slot" data-slot="${slot.slotIndex}">💾 写入</button>`
                  : ""
              }
              <button class="y2k-btn btn-load-slot" data-key="${slot.key}" ${m ? "" : "disabled"}>
                📂 读取
              </button>
              ${
                !slot.isAuto && m
                  ? `<button class="y2k-btn danger btn-del-slot" data-slot="${slot.slotIndex}">✕</button>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");

    modal.innerHTML = `
      <div class="modal-window" style="width:580px;">
        <div class="y2k-sec-head">
          <span>💾 SAVE / LOAD 存取档管理</span>
          <button class="y2k-btn" id="close-saveload-modal">✕ 关闭</button>
        </div>
        <div class="y2k-sec-body">
          ${slotsHtml}
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;padding-top:8px;border-top:1px dashed var(--border-mid);">
            <div style="display:flex;gap:8px;">
              <button class="y2k-btn" id="modal-export-json" ${state ? "" : "disabled"}>📤 导出 JSON</button>
              <label class="y2k-btn" style="cursor:pointer;">
                📥 导入 JSON
                <input type="file" id="modal-import-json" accept=".json,application/json" style="display:none;" />
              </label>
            </div>
            ${
              state
                ? `<button class="y2k-btn danger" id="modal-back-title">🏠 返回标题</button>`
                : ""
            }
          </div>
        </div>
      </div>
    `;

    modal.querySelector("#close-saveload-modal")?.addEventListener("click", () => {
      ui.saveModalOpen = false;
      renderSaveLoadModal();
    });

    modal.querySelectorAll(".btn-save-slot").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.slot);
        const noteInput = modal.querySelector(`.slot-note-input[data-slot="${idx}"]`);
        store.saveToManualSlot(idx, noteInput ? noteInput.value.trim() : "");
        renderSaveLoadModal();
      });
    });

    modal.querySelectorAll(".btn-load-slot").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await store.loadSlot(btn.dataset.key);
        renderSaveLoadModal();
      });
    });

    modal.querySelectorAll(".btn-del-slot").forEach((btn) => {
      btn.addEventListener("click", () => {
        store.deleteManualSlot(Number(btn.dataset.slot));
        renderSaveLoadModal();
      });
    });

    modal.querySelector("#modal-export-json")?.addEventListener("click", () => {
      store.exportJsonFile();
    });

    modal.querySelector("#modal-import-json")?.addEventListener("change", handleJsonFileUpload);

    modal.querySelector("#modal-back-title")?.addEventListener("click", () => {
      ui.saveModalOpen = false;
      ui.titleVisible = true;
      store.notify("back_to_title");
    });
  }

  function handleJsonFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        const stateObj = parsed.state && parsed.state.dungeon ? parsed.state : parsed;
        await window.FantaSandbox.modules.store.loadFromStateObject(stateObj);
      } catch (err) {
        alert("JSON 存档解析失败：" + err.message);
      }
    };
    reader.readAsText(file, "utf-8");
  }

  return {
    renderTitleOverlay,
    renderSaveLoadModal,
    handleJsonFileUpload
  };
})();
