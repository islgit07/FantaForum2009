/**
 * 【地图与随机生成引擎 v2.1】
 * - 正交紧邻网格生成 + 坐标紧凑归一化（消除空旷留白）
 * - 太古屋本层网格重排 + 精简跨层直线连接标签
 */
window.FantaSandbox = window.FantaSandbox || { config: {}, modules: {} };

window.FantaSandbox.modules.mapEngine = (function () {
  const DIRS = [
    { dx: 0, dy: -1 },
    { dx: 1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: -1, dy: 0 }
  ];

  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function pickRandom(arr) {
    if (!arr || !arr.length) return null;
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  /**
   * 将本层房间网格坐标紧凑平移至 (0,0) 起步，杜绝偏居一隅造成大片空白
   */
  function normalizeRoomCoordinates(rooms) {
    if (!rooms || !rooms.length) return { cols: 1, rows: 1 };
    const minGx = Math.min(...rooms.map((r) => r.gx));
    const minGy = Math.min(...rooms.map((r) => r.gy));
    rooms.forEach((r) => {
      r.gx -= minGx;
      r.gy -= minGy;
    });
    const maxGx = Math.max(...rooms.map((r) => r.gx));
    const maxGy = Math.max(...rooms.map((r) => r.gy));
    return { cols: maxGx + 1, rows: maxGy + 1 };
  }

  function rollWeightedGenericPool(weightsArr) {
    const allMonsters = window.FantaSandbox.config.monsters;
    const validPool = (weightsArr || []).filter((entry) => {
      if (entry.id === "none") return true;
      const m = allMonsters[entry.id];
      return m && m.isGenericPool === true;
    });

    const totalWeight = validPool.reduce((s, e) => s + e.weight, 0);
    if (totalWeight <= 0) return null;

    let r = Math.random() * totalWeight;
    for (const entry of validPool) {
      r -= entry.weight;
      if (r <= 0) {
        return entry.id === "none" ? null : createMonsterInstance(entry.id, false);
      }
    }
    return null;
  }

  function rollGenericMonsterForFloor(floorNum, tpl = null, isManualReroll = false) {
    // 若房间模板自身定义了模组特定通用刷怪池（如 3F 石膏雕塑展厅 1~3 只雕塑家或改头换面）
    if (tpl && Array.isArray(tpl.roomMonsterWeights) && tpl.roomMonsterWeights.length) {
      const pool = isManualReroll
        ? [{ id: "none", weight: 20 }, ...tpl.roomMonsterWeights]
        : tpl.roomMonsterWeights;
      return rollWeightedGenericPool(pool);
    }

    const floorCfg = window.FantaSandbox.config.dungeon.floors[floorNum];
    const baseWeights = floorCfg?.genericMonsterWeights || [];

    // 若在 5F/0F/6F 等默认 100% 无怪的安全层手动点击「🎲 随机」按钮，使用全馆通用池保底随机，确保点击有实际随机反馈
    const hasAnyMob = baseWeights.some((w) => w.id !== "none" && w.weight > 0);
    if (isManualReroll && !hasAnyMob) {
      return rollWeightedGenericPool([
        { id: "none", weight: 35 },
        { id: "mob_living_books", weight: 35 },
        { id: "mob_sculptor_1", weight: 15 },
        { id: "mob_head_swapper", weight: 15 }
      ]);
    }

    return rollWeightedGenericPool(baseWeights);
  }

  function createMonsterInstance(monsterId, isBoundEvent = false) {
    if (!monsterId || monsterId === "none") return null;
    const tpl = window.FantaSandbox.config.monsters[monsterId];
    if (!tpl) return null;
    return {
      monsterId: tpl.id,
      hp: tpl.maxHp,
      maxHp: tpl.maxHp,
      weakened: false,
      defeated: false,
      isBoundEvent: !!isBoundEvent,
      bossSearchProgress: tpl.isBoss ? 0 : undefined
    };
  }

  function rollGenericLootForFloor(floorNum) {
    if (floorNum === 0 || floorNum === 6) return [];
    const slotCount = randInt(1, 3) - 1; // 0 ~ 2 槽
    const slots = [];
    for (let i = 0; i < slotCount; i++) {
      slots.push({
        itemId: rollSingleGenericItemId(floorNum),
        picked: false
      });
    }
    return slots;
  }

  function rollSingleGenericItemId(floorNum) {
    const f = [5, 4, 3, 2, 1].includes(floorNum) ? floorNum : 5;
    const d6 = randInt(1, 6);
    if (d6 === 1 || d6 === 2) {
      return pickRandom(["item_chenpi_tea", "item_mint_tablet", "item_blood_bookmark"]);
    }
    if (d6 === 3 || d6 === 4) {
      return `key_${f}f`;
    }
    if (d6 === 5) {
      return pickRandom(["item_crowbar", "item_magic_eraser", "item_mustard_page"]);
    }
    return randInt(1, 2) === 1 ? `master_key_${f}f` : "item_sunny_soda";
  }

  function getAllRoomTemplatesForFloor(floorNum) {
    const cfg = window.FantaSandbox.config.dungeon.floors[floorNum];
    if (!cfg) return [];
    return [
      ...(cfg.fixedRooms || []),
      ...(cfg.chatroomPool || []),
      ...(cfg.randomRoomPool || [])
    ];
  }

  function findTemplateById(floorNum, templateId) {
    return getAllRoomTemplatesForFloor(floorNum).find((t) => t.templateId === templateId) || null;
  }

  function instantiateRoomFromTemplate(floorNum, roomId, tpl, gx, gy, isEntryVisited = false) {
    const sensoryMap = window.FantaSandbox.config.lore.sensoryCues;
    let monsterInstance = null;

    if (tpl.boundMonsterId) {
      monsterInstance = createMonsterInstance(tpl.boundMonsterId, true);
    } else if (Array.isArray(tpl.roomMonsterWeights) && tpl.roomMonsterWeights.length) {
      monsterInstance = rollGenericMonsterForFloor(floorNum, tpl, false);
    } else if (tpl.defaultGenericMonster && Math.random() < 0.8) {
      monsterInstance = createMonsterInstance(tpl.defaultGenericMonster, false);
    } else if (tpl.role === "normal") {
      monsterInstance = rollGenericMonsterForFloor(floorNum, tpl, false);
    }

    let lootSlots = [];
    if (tpl.guaranteesKey && [5, 4, 3, 2, 1].includes(floorNum)) {
      const keyId = randInt(1, 6) === 6 ? `master_key_${floorNum}f` : `key_${floorNum}f`;
      lootSlots.push({ itemId: keyId, picked: false });
      if (randInt(1, 2) === 2) {
        lootSlots.push({ itemId: rollSingleGenericItemId(floorNum), picked: false });
      }
    } else if (floorNum >= 1 && floorNum <= 5 && tpl.role !== "entry") {
      lootSlots = rollGenericLootForFloor(floorNum);
    }

    return {
      id: roomId,
      templateId: tpl.templateId,
      name: tpl.name,
      role: tpl.role || "normal",
      gx,
      gy,
      visited: !!isEntryVisited,
      intelRevealed: !!isEntryVisited,
      sensoryText: sensoryMap[tpl.sensoryType || "normal"] || sensoryMap.normal,
      desc: tpl.desc || "",
      dmNotes: tpl.dmNotes || "",
      fixedDiaryId: tpl.fixedDiaryId || null,
      fixedShardId: tpl.fixedShardId || null,
      puzzleId: tpl.puzzleId || null,
      puzzleSolved: false,
      portalType: tpl.portalType || null,
      portalTargetFloor: tpl.portalTargetFloor || null,
      targetFloor: tpl.targetFloor || null,
      monster: monsterInstance,
      lootSlots
    };
  }

  function growConnectedGridCells(cols, rows, count, anchorX, anchorY) {
    const chosen = [{ gx: anchorX, gy: anchorY }];
    const keySet = new Set([`${anchorX},${anchorY}`]);

    let guard = 0;
    while (chosen.length < count && guard < 400) {
      guard++;
      const frontier = [];
      for (const cell of chosen) {
        for (const d of DIRS) {
          const nx = cell.gx + d.dx;
          const ny = cell.gy + d.dy;
          const k = `${nx},${ny}`;
          if (nx >= 0 && nx < cols && ny >= 0 && ny < rows && !keySet.has(k)) {
            let adjCount = 0;
            for (const d2 of DIRS) {
              if (keySet.has(`${nx + d2.dx},${ny + d2.dy}`)) adjCount++;
            }
            frontier.push({ gx: nx, gy: ny, adjCount });
          }
        }
      }
      if (!frontier.length) break;
      // 适度紧凑且保留迷宫分支感
      const balanced = frontier.filter((f) => f.adjCount >= 1 && f.adjCount <= 2);
      const pick = pickRandom(balanced.length ? balanced : frontier);
      chosen.push({ gx: pick.gx, gy: pick.gy });
      keySet.add(`${pick.gx},${pick.gy}`);
    }
    return chosen;
  }

  function buildOrthogonalCorridors(rooms, floorNum, entryRoomId, guideRoomId) {
    const adjPairs = [];
    for (let i = 0; i < rooms.length; i++) {
      for (let j = i + 1; j < rooms.length; j++) {
        const a = rooms[i];
        const b = rooms[j];
        if (Math.abs(a.gx - b.gx) + Math.abs(a.gy - b.gy) === 1) {
          adjPairs.push([a.id, b.id]);
        }
      }
    }

    const inTree = new Set([rooms[0].id]);
    const treeEdges = new Set();
    const pairKey = (u, v) => (u < v ? `${u}|${v}` : `${v}|${u}`);

    let safety = 0;
    while (inTree.size < rooms.length && safety < 200) {
      safety++;
      const candidates = adjPairs.filter(
        ([u, v]) => (inTree.has(u) && !inTree.has(v)) || (inTree.has(v) && !inTree.has(u))
      );
      if (!candidates.length) break;
      const [u, v] = pickRandom(candidates);
      inTree.add(u);
      inTree.add(v);
      treeEdges.add(pairKey(u, v));
    }

    const corridors = [];
    for (const [u, v] of adjPairs) {
      const pk = pairKey(u, v);
      if (treeEdges.has(pk)) {
        corridors.push({ from: u, to: v, state: "open" });
      } else {
        const roll = Math.random();
        if (roll < 0.35) {
          corridors.push({ from: u, to: v, state: "open" });
        } else if (roll < 0.68 && floorNum >= 1 && floorNum <= 5) {
          corridors.push({ from: u, to: v, state: "locked" });
        } else {
          corridors.push({ from: u, to: v, state: "wall" });
        }
      }
    }

    if (floorNum >= 1 && floorNum <= 5 && !corridors.some((c) => c.state === "locked")) {
      const openEdges = corridors.filter(
        (c) => c.state === "open" && c.from !== guideRoomId && c.to !== guideRoomId
      );
      if (openEdges.length > 1) {
        pickRandom(openEdges).state = "locked";
      }
    }
    void entryRoomId;
    return corridors;
  }

  function bfsDistance(rooms, corridors, startId, targetId, allowLocked = true) {
    if (!startId || !targetId) return 0;
    if (startId === targetId) return 0;
    const adj = new Map();
    rooms.forEach((r) => adj.set(r.id, []));
    corridors.forEach((c) => {
      if (c.state === "open" || (allowLocked && c.state === "locked")) {
        if (adj.has(c.from)) adj.get(c.from).push(c.to);
        if (adj.has(c.to)) adj.get(c.to).push(c.from);
      }
    });

    const visited = new Set([startId]);
    const queue = [{ id: startId, dist: 0 }];
    while (queue.length) {
      const cur = queue.shift();
      for (const nxt of adj.get(cur.id) || []) {
        if (nxt === targetId) return cur.dist + 1;
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push({ id: nxt, dist: cur.dist + 1 });
        }
      }
    }
    return Infinity;
  }

  function generateSingleFloor(floorNum, isInitialPartyFloor = false) {
    const cfg = window.FantaSandbox.config.dungeon.floors[floorNum];
    if (!cfg) return null;

    if (cfg.fixedLayout) {
      const rooms = cfg.fixedRooms.map((tpl, idx) => {
        const rid = `${floorNum}F-R0${idx + 1}`;
        return instantiateRoomFromTemplate(
          floorNum,
          rid,
          tpl,
          idx,
          0,
          isInitialPartyFloor && idx === 0
        );
      });
      const corridors = [];
      for (let i = 0; i < rooms.length - 1; i++) {
        corridors.push({ from: rooms[i].id, to: rooms[i + 1].id, state: "open" });
      }
      normalizeRoomCoordinates(rooms);
      return {
        floor: floorNum,
        code: cfg.code,
        callNumber: cfg.callNumber,
        name: cfg.name,
        realm: cfg.realm,
        threat: cfg.threat,
        fixedLayout: true,
        anchored: true,
        elevatorUnlocked: floorNum === 6,
        shiftCount: 0,
        gridCols: rooms.length,
        gridRows: 1,
        rooms,
        corridors
      };
    }

    const selectedTemplates = [...cfg.fixedRooms];
    if (cfg.chatroomPool && cfg.chatroomPool.length) {
      selectedTemplates.push(pickRandom(cfg.chatroomPool));
    }
    const remainingCount = Math.max(0, cfg.roomQuota - selectedTemplates.length);
    const shuffledRandom = shuffle(cfg.randomRoomPool || []);
    for (let i = 0; i < remainingCount && i < shuffledRandom.length; i++) {
      selectedTemplates.push(shuffledRandom[i]);
    }

    const maxCols = cfg.gridCols || 4;
    const maxRows = cfg.gridRows || 3;
    let bestRooms = null;
    let bestCorridors = null;

    for (let attempt = 0; attempt < 30; attempt++) {
      const startX = randInt(0, maxCols - 1);
      const startY = randInt(0, maxRows - 1);
      const cells = growConnectedGridCells(maxCols, maxRows, selectedTemplates.length, startX, startY);
      if (cells.length < selectedTemplates.length) continue;

      const entryCell = cells[0];
      const restCells = shuffle(cells.slice(1)).sort((a, b) => {
        const da = Math.abs(a.gx - entryCell.gx) + Math.abs(a.gy - entryCell.gy);
        const db = Math.abs(b.gx - entryCell.gx) + Math.abs(b.gy - entryCell.gy);
        return db - da;
      });

      const entryTpl = selectedTemplates.find((t) => t.role === "entry") || selectedTemplates[0];
      const guideTpl = selectedTemplates.find((t) => t.role === "guide_desk");
      const stairsTpl = selectedTemplates.find((t) => t.role === "stairs_down" || t.role === "exit");
      const otherTpls = shuffle(
        selectedTemplates.filter((t) => t !== entryTpl && t !== guideTpl && t !== stairsTpl)
      );

      const orderedPairs = [{ tpl: entryTpl, cell: entryCell }];
      const poolCells = restCells.slice();

      if (stairsTpl && poolCells.length) {
        orderedPairs.push({ tpl: stairsTpl, cell: poolCells.shift() });
      }
      if (guideTpl && poolCells.length) {
        const gIdx = Math.min(poolCells.length - 1, randInt(0, Math.max(0, Math.floor(poolCells.length / 2))));
        const [gCell] = poolCells.splice(gIdx, 1);
        orderedPairs.push({ tpl: guideTpl, cell: gCell });
      }
      otherTpls.forEach((tpl) => {
        if (poolCells.length) orderedPairs.push({ tpl, cell: poolCells.shift() });
      });

      const rooms = orderedPairs.map((pair, idx) => {
        const rid = `${floorNum}F-R0${idx + 1}`;
        const isStart = isInitialPartyFloor && pair.tpl === entryTpl;
        return instantiateRoomFromTemplate(floorNum, rid, pair.tpl, pair.cell.gx, pair.cell.gy, isStart);
      });

      normalizeRoomCoordinates(rooms);

      const entryRoom = rooms.find((r) => r.role === "entry") || rooms[0];
      const guideRoom = rooms.find((r) => r.role === "guide_desk");
      const corridors = buildOrthogonalCorridors(rooms, floorNum, entryRoom.id, guideRoom ? guideRoom.id : null);
      const dist = guideRoom ? bfsDistance(rooms, corridors, entryRoom.id, guideRoom.id, true) : 2;

      if (dist >= 1 && dist < rooms.length) {
        bestRooms = rooms;
        bestCorridors = corridors;
        if (dist >= 2) break;
      }
    }

    return {
      floor: floorNum,
      code: cfg.code,
      callNumber: cfg.callNumber,
      name: cfg.name,
      realm: cfg.realm,
      threat: cfg.threat,
      fixedLayout: false,
      anchored: false,
      elevatorUnlocked: false,
      shiftCount: 0,
      gridCols: maxCols,
      gridRows: maxRows,
      rooms: bestRooms || [],
      corridors: bestCorridors || []
    };
  }

  function shiftFloorRoomLayout(floorObj, partyRoomId) {
    if (!floorObj || floorObj.fixedLayout || floorObj.anchored) {
      return { shifted: false };
    }
    const rooms = floorObj.rooms;
    if (!rooms || rooms.length < 3) return { shifted: false };

    const anchorRoom =
      rooms.find((r) => r.id === partyRoomId) ||
      rooms.find((r) => r.role === "entry") ||
      rooms[0];

    const oldSignature = rooms.map((r) => `${r.id}:${r.gx},${r.gy}`).join(";");
    const guideRoom = rooms.find((r) => r.role === "guide_desk");
    const maxCols = Math.min(4, floorObj.gridCols || 4);
    const maxRows = Math.min(3, floorObj.gridRows || 3);

    for (let attempt = 0; attempt < 35; attempt++) {
      const ax = randInt(0, maxCols - 1);
      const ay = randInt(0, maxRows - 1);
      const cells = growConnectedGridCells(maxCols, maxRows, rooms.length, ax, ay);
      if (cells.length < rooms.length) continue;

      anchorRoom.gx = cells[0].gx;
      anchorRoom.gy = cells[0].gy;
      const otherRooms = shuffle(rooms.filter((r) => r.id !== anchorRoom.id));
      const restCells = shuffle(cells.slice(1));
      otherRooms.forEach((r, idx) => {
        r.gx = restCells[idx].gx;
        r.gy = restCells[idx].gy;
      });

      normalizeRoomCoordinates(rooms);

      const newSig = rooms.map((r) => `${r.id}:${r.gx},${r.gy}`).join(";");
      if (newSig === oldSignature) continue;

      const newCorridors = buildOrthogonalCorridors(
        rooms,
        floorObj.floor,
        anchorRoom.id,
        guideRoom ? guideRoom.id : null
      );
      const newDist = guideRoom
        ? bfsDistance(rooms, newCorridors, anchorRoom.id, guideRoom.id, true)
        : 2;

      if (newDist >= 1 && newDist < rooms.length) {
        floorObj.corridors = newCorridors;
        floorObj.shiftCount = (floorObj.shiftCount || 0) + 1;
        return { shifted: true, newDist };
      }
    }
    return { shifted: false };
  }

  function rebuildCrossFloorLinks(floorsMap, existingLinks = []) {
    const discoveredSet = new Set(existingLinks.filter((l) => l.discovered).map((l) => l.id));
    const links = [];

    const getFloor = (f) => floorsMap.find((fl) => fl.floor === f);
    const findByRole = (f, role) => {
      const fl = getFloor(f);
      return fl ? fl.rooms.find((r) => r.role === role) : null;
    };

    const r0Hq = getFloor(0)?.rooms.find((r) => r.templateId === "r0_library_hq");
    const r5Entry = findByRole(5, "entry");
    if (r0Hq && r5Entry) {
      const id = "link_0f_to_5f";
      links.push({
        id,
        type: "stairs",
        label: "进入里界 5F",
        fromFloor: 0,
        fromRoomId: r0Hq.id,
        toFloor: 5,
        toRoomId: r5Entry.id,
        bidirectional: false,
        discovered: discoveredSet.has(id)
      });
    }

    for (const [upper, lower] of [[5, 4], [4, 3], [3, 2], [2, 1]]) {
      const upStairs = findByRole(upper, "stairs_down");
      const lowEntry = findByRole(lower, "entry");
      if (upStairs && lowEntry) {
        const id = `link_stairs_${upper}f_${lower}f`;
        links.push({
          id,
          type: "stairs",
          label: `书脊楼梯 (${upper}F ↔ ${lower}F)`,
          fromFloor: upper,
          fromRoomId: upStairs.id,
          toFloor: lower,
          toRoomId: lowEntry.id,
          bidirectional: true,
          discovered: discoveredSet.has(id)
        });
      }
    }

    const r6Entry = findByRole(6, "entry");
    if (r5Entry && r6Entry) {
      const id = "link_5f_gate_6f";
      links.push({
        id,
        type: "stairs",
        label: "6F封锁铁门 (需Lv.4)",
        fromFloor: 5,
        fromRoomId: r5Entry.id,
        toFloor: 6,
        toRoomId: r6Entry.id,
        bidirectional: true,
        discovered: true
      });
    }

    const r1Elev = findByRole(1, "entry");
    if (r1Elev && r6Entry) {
      const id = "link_elev_1f_6f";
      links.push({
        id,
        type: "elevator",
        label: "中央升降梯 (1F ↔ 6F · 需Lv.4)",
        fromFloor: 1,
        fromRoomId: r1Elev.id,
        toFloor: 6,
        toRoomId: r6Entry.id,
        bidirectional: true,
        discovered: discoveredSet.has(id)
      });
    }

    floorsMap.forEach((fl) => {
      fl.rooms.forEach((rm) => {
        if (rm.portalTargetFloor) {
          const targetFl = getFloor(rm.portalTargetFloor);
          if (targetFl && targetFl.rooms.length) {
            const linkId = `link_portal_${rm.id}_to_${rm.portalTargetFloor}f`;
            const prev = existingLinks.find((l) => l.id === linkId);
            let targetRm = prev ? targetFl.rooms.find((tr) => tr.id === prev.toRoomId) : null;
            if (!targetRm) {
              const nonEntry = targetFl.rooms.filter((tr) => tr.role !== "entry");
              targetRm = pickRandom(nonEntry.length ? nonEntry : targetFl.rooms);
            }
            links.push({
              id: linkId,
              type: rm.portalType || "chute",
              label:
                rm.portalType === "ink_crack"
                  ? `渗墨夹缝 (${fl.floor}F → ${rm.portalTargetFloor}F)`
                  : `分拣滑槽 (${fl.floor}F → ${rm.portalTargetFloor}F)`,
              fromFloor: fl.floor,
              fromRoomId: rm.id,
              toFloor: rm.portalTargetFloor,
              toRoomId: targetRm.id,
              bidirectional: false,
              discovered: discoveredSet.has(linkId)
            });
          }
        }
      });
    });

    return links;
  }

  function generateFullDungeon(startInPrologue = false) {
    const order = window.FantaSandbox.config.dungeon.floorOrder;
    const startFloor = startInPrologue ? 0 : 5;
    const floors = order.map((f) => generateSingleFloor(f, f === startFloor));
    const startFlObj = floors.find((fl) => fl.floor === startFloor);
    const startRoom = startFlObj.rooms[0];
    const crossFloorLinks = rebuildCrossFloorLinks(floors, []);
    return {
      currentFloor: startFloor,
      currentRoomId: startRoom.id,
      floors,
      crossFloorLinks
    };
  }

  return {
    randInt,
    pickRandom,
    normalizeRoomCoordinates,
    rollGenericMonsterForFloor,
    rollGenericLootForFloor,
    rollSingleGenericItemId,
    createMonsterInstance,
    getAllRoomTemplatesForFloor,
    findTemplateById,
    instantiateRoomFromTemplate,
    bfsDistance,
    generateSingleFloor,
    shiftFloorRoomLayout,
    rebuildCrossFloorLinks,
    generateFullDungeon
  };
})();
