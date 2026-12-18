/**
 * 【应用总入口装配器 v2.1】
 * 绑定 #top-bar 固定按钮、左右侧边栏可拉伸分隔条 (#resizer-left / #resizer-right)、
 * 中央 3D/2D 视口 (viewport3d.renderStage) 与内嵌底部小队栏 (partyDock.renderPartyDock)。
 */
(function () {
  function syncTopBarState() {
    const store = window.FantaSandbox.modules.store;
    const state = store.getState();
    const ui = store.getUi();

    const roundEl = document.getElementById("top-round-num");
    if (roundEl && state) {
      roundEl.textContent = `R${String(state.meta.currentRound || 1).padStart(2, "0")}`;
    }

    document.getElementById("btn-view-gm")?.classList.toggle("active-toggle", ui.viewMode === "gm");
    document.getElementById("btn-view-fog")?.classList.toggle("active-toggle", ui.viewMode === "player_fog");

    document.getElementById("btn-skin-surface")?.classList.toggle("active-toggle", ui.theme === "surface");
    document.getElementById("btn-skin-abyss")?.classList.toggle("active-toggle", ui.theme === "abyss");

    document.getElementById("btn-cam-3d")?.classList.toggle("active-toggle", ui.cameraMode === "iso3d");
    document.getElementById("btn-cam-2d")?.classList.toggle("active-toggle", ui.cameraMode === "single2d");
  }

  function initTopBarEvents() {
    const store = window.FantaSandbox.modules.store;
    const ui = store.getUi();

    document.getElementById("btn-open-title")?.addEventListener("click", () => {
      ui.titleVisible = true;
      store.notify("open_title");
    });

    document.getElementById("btn-open-save")?.addEventListener("click", () => {
      ui.saveModalOpen = true;
      window.FantaSandbox.modules.titleAndSaveLoad.renderSaveLoadModal();
    });

    document.getElementById("btn-open-load")?.addEventListener("click", () => {
      ui.saveModalOpen = true;
      window.FantaSandbox.modules.titleAndSaveLoad.renderSaveLoadModal();
    });

    document.getElementById("btn-sync-json")?.addEventListener("click", () => {
      store.exportJsonFile();
    });

    const hiddenJsonInput = document.getElementById("hidden-json-file-input");
    document.getElementById("btn-import-json")?.addEventListener("click", () => {
      hiddenJsonInput?.click();
    });
    hiddenJsonInput?.addEventListener("change", window.FantaSandbox.modules.titleAndSaveLoad.handleJsonFileUpload);

    document.getElementById("btn-round-prev")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.meta.currentRound = Math.max(1, (st.meta.currentRound || 1) - 1);
      }, "轮次-1");
    });

    document.getElementById("btn-round-next")?.addEventListener("click", () => {
      store.commitMutation((st) => {
        st.meta.currentRound = (st.meta.currentRound || 1) + 1;
      }, "轮次+1");
    });

    document.getElementById("btn-view-gm")?.addEventListener("click", () => {
      ui.viewMode = "gm";
      store.notify("view_gm");
    });

    document.getElementById("btn-view-fog")?.addEventListener("click", () => {
      ui.viewMode = "player_fog";
      store.notify("view_fog");
    });

    document.getElementById("btn-skin-surface")?.addEventListener("click", () => {
      store.applyTheme("surface");
      store.saveToAutoSlot();
      store.notify("theme_surface");
    });

    document.getElementById("btn-skin-abyss")?.addEventListener("click", () => {
      store.applyTheme("abyss");
      store.saveToAutoSlot();
      store.notify("theme_abyss");
    });

    document.getElementById("btn-export-png")?.addEventListener("click", () => {
      window.FantaSandbox.modules.viewport3d.exportCurrentFloorMapPng();
    });
  }

  function initSidebarResizers() {
    const leftResizer = document.getElementById("resizer-left");
    const rightResizer = document.getElementById("resizer-right");
    const rootStyle = document.documentElement.style;

    try {
      const savedLeft = Number(localStorage.getItem("fanta_ui_left_w"));
      const savedRight = Number(localStorage.getItem("fanta_ui_right_w"));
      if (savedLeft >= 210 && savedLeft <= 480) rootStyle.setProperty("--left-sidebar-w", `${savedLeft}px`);
      if (savedRight >= 265 && savedRight <= 560) rootStyle.setProperty("--right-sidebar-w", `${savedRight}px`);
    } catch (e) {}

    let activeSide = null;

    leftResizer?.addEventListener("mousedown", (e) => {
      e.preventDefault();
      activeSide = "left";
      leftResizer.classList.add("is-dragging");
      document.body.style.cursor = "col-resize";
    });

    rightResizer?.addEventListener("mousedown", (e) => {
      e.preventDefault();
      activeSide = "right";
      rightResizer.classList.add("is-dragging");
      document.body.style.cursor = "col-resize";
    });

    window.addEventListener("mousemove", (e) => {
      if (!activeSide) return;
      if (activeSide === "left") {
        const w = Math.max(210, Math.min(480, e.clientX));
        rootStyle.setProperty("--left-sidebar-w", `${w}px`);
        try { localStorage.setItem("fanta_ui_left_w", String(w)); } catch (err) {}
      } else if (activeSide === "right") {
        const w = Math.max(265, Math.min(560, window.innerWidth - e.clientX));
        rootStyle.setProperty("--right-sidebar-w", `${w}px`);
        try { localStorage.setItem("fanta_ui_right_w", String(w)); } catch (err) {}
      }
      window.FantaSandbox.modules.viewport3d.scheduleCrossLinksUpdate();
    });

    window.addEventListener("mouseup", () => {
      if (!activeSide) return;
      activeSide = null;
      leftResizer?.classList.remove("is-dragging");
      rightResizer?.classList.remove("is-dragging");
      document.body.style.cursor = "";
      window.FantaSandbox.modules.viewport3d.scheduleCrossLinksUpdate();
    });
  }

  function renderAll() {
    const mods = window.FantaSandbox.modules;
    syncTopBarState();
    mods.titleAndSaveLoad.renderTitleOverlay();
    mods.titleAndSaveLoad.renderSaveLoadModal();

    if (mods.store.getState()) {
      mods.toolsAndDice.renderLeftSidebar();
      mods.viewport3d.renderStage();
      mods.dmSidebar.renderDmSidebar();
      mods.partyDock.renderPartyDock();
    }
  }

  window.addEventListener("DOMContentLoaded", async () => {
    const store = window.FantaSandbox.modules.store;
    const viewport = window.FantaSandbox.modules.viewport3d;

    initTopBarEvents();
    viewport.initViewportEvents();
    initSidebarResizers();

    store.subscribe(() => {
      renderAll();
    });

    await store.createNewCampaign({ startAt5F: false });
    store.getUi().titleVisible = true;
    renderAll();
  });
})();
