
const GRID_SIZE = 8;
const FINAL_FLOOR = 6;
const SAVE_KEY = "dungeon_run_v3";
const CLASSES = {
    guardian: { name: "守卫", hp: 32, atk: 4, shield: 6, skill: "壁垒", effect: "获得 9 点护盾。", cost: 2 },
    ranger: { name: "游侠", hp: 26, atk: 5, shield: 2, skill: "穿心箭", effect: "造成攻击 +4 的穿甲伤害，敌人无法反击。", cost: 2 },
    mage: { name: "术士", hp: 24, atk: 4, shield: 3, skill: "星火", effect: "对所有已发现的敌人造成穿甲伤害，伤害为攻击力 +3，无反击。", cost: 3 }
};
const MASTERIES = {
    guardian: {
        thorns: { name: "荆棘盾", desc: "普通攻击遭到反击时，将护盾吸收的伤害等量反弹，穿透护甲。" },
        grace: { name: "圣佑", desc: "每次施放壁垒，额外恢复 5 点生命。" }
    },
    ranger: {
        volley: { name: "分裂箭", desc: "穿心箭还会命中另一名已发现且生命最低的敌人，造成等同攻击力的穿甲伤害。" },
        hunt: { name: "追猎", desc: "穿心箭击杀目标时，额外恢复 1 能量。连续击杀可以连续施放。" }
    },
    mage: {
        siphon: { name: "汲魂", desc: "星火每命中一个敌人，恢复 2 点生命。聚集更多敌人再出手。" },
        eclipse: { name: "血焰", desc: "生命高于 3 时，星火自动消耗 3 生命，对每个目标额外造成 5 点伤害。生命不足时正常施放。" }
    }
};

const MONSTERS = [
    { name: "苔藓史莱姆", icon: "slime", hp: 5, atk: 2, minFloor: 1, trait: "normal" },
    { name: "洞穴蝙蝠", icon: "bat", hp: 7, atk: 3, minFloor: 1, trait: "charge" },
    { name: "哥布林", icon: "goblin", hp: 9, atk: 3, minFloor: 2, trait: "normal" },
    { name: "铁甲骷髅", icon: "skeleton", hp: 11, atk: 4, minFloor: 3, trait: "armor" },
    { name: "狂怒石像", icon: "golem", hp: 14, atk: 4, minFloor: 4, trait: "rage" },
    { name: "深渊守卫", icon: "demon", hp: 16, atk: 5, minFloor: 5, trait: "charge" }
];
// Resolve icons by name because earlier saves contain legacy icon strings.
const MONSTER_ART = {
    ...Object.fromEntries(MONSTERS.map(monster => [monster.name, monster.icon])),
    "铁门典狱长": "warden", "黑雾之心": "abyss"
};
const RELICS = {
    blade: { name: "磨砺之刃", desc: "攻击 +2。", apply: p => { p.atk += 2; } },
    heart: { name: "生命之种", desc: "生命上限 +8，并恢复 8 点生命。", apply: p => { p.maxHp += 8; p.hp += 8; } },
    shell: { name: "守护纹章", desc: "立即获得 6 护盾，此后每次进入楼层再获得 4 护盾。", apply: p => { p.shield += 6; p.floorShield += 4; } },
    fang: { name: "血月獠牙", desc: "每次击杀恢复 2 点生命，可叠加。", apply: p => { p.lifeSteal += 2; } },
    purse: { name: "贪婪钱袋", desc: "立即获得 15 金币，此后每次击杀额外获得 2 金币。", apply: p => { p.gold += 15; p.bounty += 2; } },
    flask: { name: "炼金手册", desc: "获得 2 瓶药水，所有药水的恢复量 +4。", apply: p => { p.potions += 2; p.potionPower += 4; } },
    spark: { name: "星火余烬", desc: "能量上限 +1 并回满，职业技能效果 +2。", apply: p => { p.maxEnergy++; p.energy = p.maxEnergy; p.skillPower += 2; } },
    powder: { name: "爆破专家", desc: "获得 2 枚炸弹，所有炸弹的伤害 +5。", apply: p => { p.bombs += 2; p.bombPower += 5; } }
};
const NAMES = { empty: "石砖", potion: "药水", shield: "护盾", sword: "武器", gold: "金币", key: "钥匙", door: "出口", bomb: "炸弹", chest: "宝箱", shop: "商人", camp: "营地", shrine: "祭坛", trap: "陷阱" };
const TRAITS = { normal: "普通攻击", charge: "先蓄力，下一次反击造成双倍伤害", armor: "普通攻击伤害减少 2，技能和炸弹可穿甲", rage: "生命低于一半时，反击伤害 +3" };
let player = null;
let tiles = [];
let isGameOver = false;
let pending = null;
let targetMode = null;
let history = [];
let storageFailed = false;
let previousFocus = null;

const el = id => document.getElementById(id);
const randomItem = items => items[Math.floor(Math.random() * items.length)];

function shuffled(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

function getNeighbors(id) {
    const result = [];
    if (id >= GRID_SIZE) result.push(id - GRID_SIZE);
    if (id < GRID_SIZE * (GRID_SIZE - 1)) result.push(id + GRID_SIZE);
    if (id % GRID_SIZE > 0) result.push(id - 1);
    if (id % GRID_SIZE < GRID_SIZE - 1) result.push(id + 1);
    return result;
}

function readStorage(key, fallback) {
    try {
        const text = localStorage.getItem(key);
        return text ? JSON.parse(text) : fallback;
    } catch {
        storageFailed = true;
        return fallback;
    }
}

function writeStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        storageFailed = true;
        return false;
    }
}

function validSave(save) {
    if (!save || save.version !== 3 || !save.player || !Array.isArray(save.tiles) || save.tiles.length !== 64) return false;
    const p = save.player;
    if (!Object.hasOwn(CLASSES, p.classId) || !Number.isInteger(p.floor) || p.floor < 1 || p.floor > FINAL_FLOOR) return false;
    if (p.mastery != null && !Object.hasOwn(MASTERIES[p.classId], p.mastery)) return false;
    const fields = ["hp", "maxHp", "atk", "shield", "gold", "energy", "maxEnergy", "potions", "bombs", "potionPower", "bombPower", "skillPower", "floorShield", "lifeSteal", "bounty", "kills"];
    if (!fields.every(key => Number.isSafeInteger(p[key]) && p[key] >= 0) || p.hp > p.maxHp || p.energy > p.maxEnergy || p.maxHp < 1 || p.atk < 1) return false;
    if (typeof p.hasKey !== "boolean" || !Array.isArray(p.relics) || !p.relics.every(key => Object.hasOwn(RELICS, key))) return false;
    if (!Array.isArray(save.history) || !save.history.every(msg => typeof msg === "string") || typeof save.isGameOver !== "boolean") return false;
    if (!save.isGameOver && p.hp <= 0) return false;
    if (!save.tiles.every((tile, id) => {
        if (!tile || tile.id !== id || typeof tile.revealed !== "boolean") return false;
        if (tile.type !== "monster") return Object.hasOwn(NAMES, tile.type);
        const m = tile.data;
        return m && typeof m.name === "string" && typeof m.icon === "string" && Object.hasOwn(TRAITS, m.trait)
            && ["hp", "maxHp", "atk", "turn"].every(key => Number.isSafeInteger(m[key]) && m[key] >= 0)
            && m.hp > 0 && m.hp <= m.maxHp && typeof m.boss === "boolean";
    })) return false;
    if (save.pending) {
        const event = save.pending;
        if (event.type === "upgrade") {
            if (p.floor >= FINAL_FLOOR || !p.hasKey || !Array.isArray(event.choices) || event.choices.length !== 3 || new Set(event.choices).size !== 3 || !event.choices.every(key => Object.hasOwn(RELICS, key))) return false;
        } else if (!["shop", "camp", "shrine"].includes(event.type) || !save.tiles[event.tileId]?.revealed || save.tiles[event.tileId].type !== event.type) return false;
    }
    return true;
}

function saveRun() {
    if (!player) return;
    const saved = writeStorage(SAVE_KEY, { version: 3, player, tiles, isGameOver, pending, history, savedAt: Date.now() });
    el("save-status").textContent = saved ? "本局已自动保存并同步" : "本机存储不可用，关闭页面后本局进度可能丢失。";
    if (saved) uploadSave();
}

function log(message) {
    history.unshift(message);
    history = history.slice(0, 12);
}

function commit(message) {
    if (message) log(message);
    render();
    saveRun();
}

// Icon IDs come from the UI or the fixed item and monster dictionaries.
function drawIcon(node, id) {
    node.setAttribute("aria-hidden", "true");
    node.innerHTML = '<svg class="icon"><use href="/static/assets/icons.svg#' + id + '"></use></svg>';
}

function icon(id) {
    const node = document.createElement("i");
    drawIcon(node, id);
    return node;
}

function classDetails(button, id) {
    const job = CLASSES[id];
    const stats = document.createElement("span");
    stats.className = "starting-stats";
    for (const [symbol, title, value] of [["heart", "生命", job.hp], ["sword", "攻击", job.atk], ["shield", "护盾", job.shield]]) {
        const stat = document.createElement("span");
        stat.append(icon(symbol), title + " " + value);
        stats.appendChild(stat);
    }
    const skill = document.createElement("span");
    skill.className = "skill-name";
    skill.append(job.skill, icon("energy"), job.cost + " 能量");
    const desc = document.createElement("small");
    desc.textContent = job.effect;
    const action = document.createElement("span");
    action.className = "depart";
    action.append("选择" + job.name, icon("arrow"));
    button.append(stats, skill, desc, action);
}

function showModal(title, description, choices) {
    if (el("game-modal").hidden) previousFocus = document.activeElement;
    el("game-modal").dataset.mode = choices.some(choice => choice.classId) ? "classes" : "event";
    el("modal-title").textContent = title;
    el("modal-desc").textContent = description;
    el("modal-actions").replaceChildren();
    choices.forEach(choice => {
        const button = document.createElement("button");
        button.className = "choice" + (choice.secondary ? " secondary" : "");
        button.disabled = Boolean(choice.disabled);
        if (choice.classId) {
            button.classList.add("class-choice");
            const portrait = document.createElement("span");
            portrait.className = "class-art";
            portrait.dataset.class = choice.classId;
            portrait.setAttribute("aria-hidden", "true");
            button.appendChild(portrait);
        }
        const label = document.createElement("strong");
        label.textContent = choice.label;
        button.appendChild(label);
        if (choice.classId) {
            classDetails(button, choice.classId);
        } else if (choice.desc) {
            const description = document.createElement("small");
            description.textContent = choice.desc;
            button.appendChild(description);
        }
        button.onclick = choice.action;
        el("modal-actions").appendChild(button);
    });
    el("game-modal").hidden = false;
    el("game-modal").scrollTop = 0;
    document.querySelector(".game-shell").inert = true;
    document.querySelector(".modal").focus({ preventScroll: true });
}

function closeModal() {
    el("game-modal").hidden = true;
    document.querySelector(".game-shell").inert = false;
    if (previousFocus?.isConnected) previousFocus.focus();
}

function showClassSelection(canReturn = false) {
    const choices = Object.entries(CLASSES).map(([id, job]) => ({
        label: job.name, classId: id, action: () => startNewGame(id)
    }));
    if (canReturn) choices.push({ label: "返回当前冒险", secondary: true, action: closeModal });
    showModal("谁将走入黑雾？", "每次击杀恢复 1 能量，进入新楼层时能量回满。", choices);
}

function showMastery() {
    if (!player || !el("game-modal").hidden) return;
    const options = MASTERIES[player.classId];
    const chosen = options[player.mastery];
    const canChoose = !chosen && !isGameOver && (player.hasKey || player.floor > 1);
    const choices = chosen ? [] : Object.entries(options).map(([key, option]) => ({
        label: option.name, desc: option.desc, disabled: !canChoose,
        action: () => {
            if (!canChoose || player.mastery || isGameOver) return;
            player.mastery = key;
            targetMode = null;
            closeModal();
            commit("领悟「" + option.name + "」。" + option.desc);
        }
    }));
    choices.push({ label: canChoose ? "稍后选择" : "返回地图", secondary: true, action: closeModal });
    showModal(chosen?.name || CLASSES[player.classId].name + "专精",
        chosen?.desc || (canChoose ? "选择一项专精，持续到本次冒险结束，途中无法更换。" : "获得第一层钥匙后可选择一项专精。"), choices);
}

function startNewGame(classId = "guardian") {
    const job = CLASSES[classId];
    if (!job) return;
    player = {
        classId, hp: job.hp, maxHp: job.hp, shield: job.shield, atk: job.atk, gold: 12,
        hasKey: false, floor: 1, energy: 3, maxEnergy: 3, potions: 1, bombs: 1,
        potionPower: 10, bombPower: 12, skillPower: 0, floorShield: 0, lifeSteal: 0, bounty: 0,
        kills: 0, relics: []
    };
    history = [];
    pending = null;
    targetMode = null;
    isGameOver = false;
    closeModal();
    generateFloor();
    commit("带上补给出发。寻找钥匙与出口，空地数字提示四邻的怪物或陷阱数量。");
}

function generateFloor() {
    player.hasKey = false;
    player.energy = player.maxEnergy;
    player.shield += player.floorShield;
    targetMode = null;
    tiles = Array.from({ length: GRID_SIZE ** 2 }, (_, id) => ({ id, revealed: false, type: "empty", data: null }));
    const start = randomItem([27, 28, 35, 36]);
    const safe = new Set([start, ...getNeighbors(start)]);
    safe.forEach(id => { tiles[id].revealed = true; });
    const positions = shuffled(tiles.map(tile => tile.id).filter(id => !safe.has(id)));
    function place(type, data = null) {
        const tile = tiles[positions.pop()];
        tile.type = type;
        tile.data = data;
    }
    const items = { key: 1, door: 1, potion: 3, shield: 2, sword: 2, gold: 4, bomb: 1, chest: 2, shop: 1, camp: 1, shrine: 1, trap: 3 };
    for (const [type, count] of Object.entries(items)) {
        for (let i = 0; i < count; i++) place(type);
    }
    if (player.floor % 3 === 0) {
        const finalBoss = player.floor === FINAL_FLOOR;
        const name = finalBoss ? "黑雾之心" : "铁门典狱长";
        place("monster", {
            name, icon: MONSTER_ART[name],
            hp: finalBoss ? 54 : 30, maxHp: finalBoss ? 54 : 30, atk: finalBoss ? 10 : 7,
            trait: "charge", boss: true, turn: 0
        });
    }
    const candidates = MONSTERS.filter(monster => monster.minFloor <= player.floor);
    const count = Math.min(6 + player.floor, positions.length);
    for (let i = 0; i < count; i++) {
        const monster = randomItem(candidates);
        const hp = monster.hp + (player.floor - 1) * 2;
        place("monster", { ...monster, hp, maxHp: hp, atk: monster.atk + Math.floor((player.floor - 1) / 2), boss: false, turn: 0 });
    }
}

function canAct() {
    return player && !isGameOver && !pending && el("game-modal").hidden;
}

function isBlocked(tile) {
    return getNeighbors(tile.id).some(id => tiles[id].revealed && tiles[id].type === "monster");
}

function clearTile(tile) {
    tile.type = "empty";
    tile.data = null;
}

function damagePlayer(amount) {
    const absorbed = Math.min(player.shield, amount);
    player.shield -= absorbed;
    const lost = Math.min(player.hp, amount - absorbed);
    player.hp -= lost;
    return "护盾吸收 " + absorbed + "，生命减少 " + lost;
}

function heal(amount) {
    const restored = Math.min(player.maxHp - player.hp, amount);
    player.hp += restored;
    return restored;
}

function intent(monster) {
    if (monster.trait === "charge") return monster.turn % 2 === 0 ? 0 : monster.atk * 2;
    return monster.atk + (monster.trait === "rage" && monster.hp <= monster.maxHp / 2 ? 3 : 0);
}

function hitMonster(tile, amount, retaliate = false) {
    const monster = tile.data;
    // Resolve the displayed intent before damage can move a raging enemy below half health.
    const incoming = intent(monster);
    const armor = retaliate && monster.trait === "armor" ? 2 : 0;
    const damage = Math.min(monster.hp, Math.max(1, amount - armor));
    monster.hp -= damage;
    if (monster.hp <= 0) {
        const gold = (monster.boss ? 20 : 3 + player.floor) + player.bounty;
        player.gold += gold;
        player.kills++;
        player.energy = Math.min(player.maxEnergy, player.energy + 1);
        heal(player.lifeSteal);
        clearTile(tile);
        return "击败" + monster.name + "，获得 " + gold + " 金币，恢复 1 能量。";
    }
    let message = "对" + monster.name + "造成 " + damage + " 伤害。";
    if (retaliate) {
        monster.turn++;
        const reflect = player.mastery === "thorns" ? Math.min(player.shield, incoming) : 0;
        message += incoming === 0 ? "敌人正在蓄力，下次反击伤害翻倍！" : damagePlayer(incoming) + "。";
        if (reflect && player.hp > 0) message += "荆棘盾反弹。" + hitMonster(tile, reflect);
    }
    return message;
}

function handleTileClick(tile) {
    if (!canAct() || tiles[tile.id] !== tile) return;
    if (targetMode) {
        if (!tile.revealed || tile.type !== "monster") return;
        const mode = targetMode;
        targetMode = null;
        if (mode === "bomb") {
            if (player.bombs < 1) return;
            player.bombs--;
            commit(hitMonster(tile, player.bombPower) + "炸弹不会触发反击。");
        } else {
            const cost = CLASSES[player.classId].cost;
            if (player.energy < cost) return;
            player.energy -= cost;
            let message = hitMonster(tile, player.atk + 4 + player.skillPower);
            if (player.mastery === "hunt" && tile.type === "empty") {
                player.energy = Math.min(player.maxEnergy, player.energy + 1);
                message += "追猎额外恢复 1 能量。";
            } else if (player.mastery === "volley") {
                const other = tiles.filter(t => t !== tile && t.revealed && t.type === "monster")
                    .sort((a, b) => a.data.hp - b.data.hp)[0];
                if (other) message += "分裂箭。" + hitMonster(other, player.atk);
            }
            commit(message + "穿心箭不会触发反击。");
        }
        return;
    }
    if (!tile.revealed) {
        if (isBlocked(tile) || !getNeighbors(tile.id).some(id => tiles[id].revealed)) return;
        tile.revealed = true;
        if (tile.type === "trap") {
            const message = "踩中陷阱！" + damagePlayer(3 + Math.floor(player.floor / 2)) + "。";
            clearTile(tile);
            finishAction(message);
        } else if (tile.type === "monster") {
            commit("发现" + tile.data.name + "。" + TRAITS[tile.data.trait] + "。");
        } else {
            commit("发现" + NAMES[tile.type] + (tile.type === "empty" ? "，可以继续探索。" : "，再次点击即可互动。"));
        }
        return;
    }
    if (tile.type === "monster") {
        finishAction(hitMonster(tile, player.atk, true));
        return;
    }
    if (["shop", "camp", "shrine"].includes(tile.type)) {
        pending = { type: tile.type, tileId: tile.id };
        targetMode = null;
        saveRun();
        showEvent();
        return;
    }
    if (tile.type === "door") {
        if (!player.hasKey) return commit("出口需要本层钥匙。");
        if (tiles.some(t => t.type === "monster" && t.data.boss)) return commit("出口被首领封印。先击败本层守关首领。");
        if (player.floor === FINAL_FLOOR) return endRun(true);
        pending = { type: "upgrade", choices: shuffled(Object.keys(RELICS)).slice(0, 3) };
        saveRun();
        showEvent();
        return;
    }
    const unlockMastery = tile.type === "key" && player.floor === 1 && !player.mastery;
    let message;
    switch (tile.type) {
        case "potion": player.potions++; message = "药水放入背包，受伤时可使用。"; break;
        case "bomb": player.bombs++; message = "获得一枚炸弹，可对已发现的敌人使用。"; break;
        case "shield": player.shield += 5; message = "获得 5 点护盾。"; break;
        case "sword": player.atk++; message = "拾取武器，攻击永久 +1。"; break;
        case "gold": player.gold += 7; message = "获得 7 金币，可以向商人购买补给。"; break;
        case "key": player.hasKey = true; message = "拿到本层钥匙。可以继续搜寻物资，也可以寻找出口。"; break;
        case "chest": {
            const gold = 8 + player.floor * 2;
            player.gold += gold;
            const supply = randomItem(["potions", "bombs"]);
            player[supply]++;
            message = "打开宝箱，获得 " + gold + " 金币和一" + (supply === "potions" ? "瓶药水。" : "枚炸弹。");
            break;
        }
        default: return;
    }
    clearTile(tile);
    commit(message);
    if (unlockMastery) showMastery();
}

function finishAction(message) {
    if (player.hp <= 0) {
        log(message);
        endRun(false);
    } else commit(message);
}

function usePotion() {
    if (!canAct() || player.potions < 1 || player.hp >= player.maxHp) return;
    targetMode = null;
    player.potions--;
    commit("使用药水，恢复 " + heal(player.potionPower) + " 点生命。");
}

function selectBomb() {
    if (!canAct() || player.bombs < 1) return;
    if (!tiles.some(tile => tile.revealed && tile.type === "monster")) return commit("先发现一个敌人，再使用炸弹。");
    targetMode = targetMode === "bomb" ? null : "bomb";
    render();
}

function useSkill() {
    if (!canAct()) return;
    const job = CLASSES[player.classId];
    if (player.energy < job.cost) return;
    if (player.classId === "ranger") {
        if (!tiles.some(tile => tile.revealed && tile.type === "monster")) return commit("先发现一个敌人，再使用穿心箭。");
        targetMode = targetMode === "skill" ? null : "skill";
        render();
        return;
    }
    targetMode = null;
    if (player.classId === "guardian") {
        player.energy -= job.cost;
        player.shield += 9 + player.skillPower;
        const bonus = player.mastery === "grace" ? "圣佑恢复 " + heal(5) + " 生命。" : "";
        commit("施放壁垒，获得 " + (9 + player.skillPower) + " 点护盾。" + bonus);
    } else {
        const enemies = tiles.filter(tile => tile.revealed && tile.type === "monster");
        if (!enemies.length) return commit("先发现敌人，再施放星火。");
        player.energy -= job.cost;
        const empowered = player.mastery === "eclipse" && player.hp > 3;
        if (empowered) player.hp -= 3;
        const messages = enemies.map(tile => hitMonster(tile, player.atk + 3 + player.skillPower + (empowered ? 5 : 0)));
        if (empowered) messages.unshift("血焰消耗 3 生命。");
        if (player.mastery === "siphon") messages.unshift("汲魂恢复 " + heal(2 * enemies.length) + " 生命。");
        commit("星火席卷 " + enemies.length + " 个敌人，无反击。" + messages.join(""));
    }
}

function resolveEvent(action) {
    if (!pending || pending.type === "upgrade" || isGameOver) return;
    const tile = tiles[pending.tileId];
    const message = action();
    clearTile(tile);
    pending = null;
    closeModal();
    commit(message);
}

function leaveEvent() {
    pending = null;
    closeModal();
    commit();
}

function shopOffers() {
    return [
        { name: "一瓶药水", price: 10, effect: () => { player.potions++; } },
        { name: "一枚炸弹", price: 14, effect: () => { player.bombs++; } },
        { name: "武器锻造 · 攻击 +1", price: 18 + player.floor * 2, effect: () => { player.atk++; } }
    ];
}

function buyItem(index) {
    if (pending?.type !== "shop" || isGameOver) return;
    const offer = shopOffers()[index];
    if (!offer || player.gold < offer.price) return;
    player.gold -= offer.price;
    offer.effect();
    commit("花费 " + offer.price + " 金币，购买" + offer.name + "。");
    showEvent();
}

function chooseUpgrade(key) {
    if (pending?.type !== "upgrade" || !pending.choices.includes(key) || isGameOver) return;
    RELICS[key].apply(player);
    player.relics.push(key);
    player.floor++;
    heal(5);
    pending = null;
    closeModal();
    generateFloor();
    commit("获得「" + RELICS[key].name + "」，进入第 " + player.floor + " 层。恢复至多 5 生命，能量回满。");
}

function showEvent() {
    if (!pending) return;
    if (pending.type === "upgrade") {
        showModal("带着祝福走向深处", "本次只能选择一项，效果持续到本局结束。进入下一层恢复至多 5 生命，能量回满。", pending.choices.map(key => ({
            label: RELICS[key].name, desc: RELICS[key].desc, action: () => chooseUpgrade(key)
        })));
    } else if (pending.type === "shop") {
        showModal("烛火商人", "你有 " + player.gold + " 金币。商人会留在这里，探索后可以回来购买。", [
            ...shopOffers().map((offer, index) => ({ label: offer.name + " · " + offer.price + " 金币", disabled: player.gold < offer.price, action: () => buyItem(index) })),
            { label: "继续探索", secondary: true, action: leaveEvent }
        ]);
    } else if (pending.type === "camp") {
        showModal("一处安静的营地", "营火只能使用一次。也可以先离开，需要时再回来。", [
            { label: "休息", desc: "恢复至多 12 点生命。", disabled: player.hp === player.maxHp, action: () => resolveEvent(() => "营地休息，恢复 " + heal(12) + " 点生命。") },
            { label: "加固装备", desc: "获得 8 点护盾。", action: () => resolveEvent(() => { player.shield += 8; return "营火熄灭，装备加固，护盾 +8。"; }) },
            { label: "稍后再来", secondary: true, action: leaveEvent }
        ]);
    } else if (pending.type === "shrine") {
        showModal("低语祭坛", "祭坛接受一次献祭。生命献祭会直接扣除生命，护盾无法抵挡。", [
            { label: "献出 6 生命", desc: "攻击永久 +2，至少需要 7 生命。", disabled: player.hp <= 6, action: () => {
                if (player.hp <= 6) return;
                resolveEvent(() => { player.hp -= 6; player.atk += 2; return "献祭 6 生命，获得 2 攻击。"; });
            } },
            { label: "献出 12 金币", desc: "生命上限 +5，并恢复 5 生命。", disabled: player.gold < 12, action: () => {
                if (player.gold < 12) return;
                resolveEvent(() => { player.gold -= 12; player.maxHp += 5; player.hp += 5; return "献祭 12 金币，生命上限和当前生命 +5。"; });
            } },
            { label: "暂时离开", secondary: true, action: leaveEvent }
        ]);
    }
}

function leaderboard() {
    const records = readStorage("dungeon_lb", []);
    if (!Array.isArray(records)) return [];
    return records.filter(record => record && Number.isFinite(record.floor) && Number.isFinite(record.gold)).slice(0, 5);
}

function endRun(won) {
    if (isGameOver) return;
    isGameOver = true;
    pending = null;
    targetMode = null;
    player.won = won;
    const records = leaderboard();
    records.push({ floor: player.floor, gold: player.gold, kills: player.kills, won, className: CLASSES[player.classId].name, time: new Date().toLocaleString("zh-CN") });
    records.sort((a, b) => Number(Boolean(b.won)) - Number(Boolean(a.won)) || b.floor - a.floor || b.gold - a.gold);
    writeStorage("dungeon_lb", records.slice(0, 5));
    commit(won ? "黑雾之心已经沉寂。你带着战利品返回了地面。" : "你倒在了地牢深处。本次冒险结束。");
    showEnding();
    submitScore(won);
}

function showEnding() {
    showModal(player.won ? "黑雾散尽，你归来了" : "火光熄灭了", "抵达第 " + player.floor + " 层 · 击败 " + player.kills + " 个敌人 · 剩余 " + player.gold + " 金币\n收集了 " + player.relics.length + " 项祝福。换一种职业或成长路线，再试一次。", [
        { label: "开启新的冒险", action: () => showClassSelection(true) },
        { label: "查看本局地图", secondary: true, action: closeModal }
    ]);
}

function renderBoard() {
    const focusedId = document.activeElement?.dataset?.tileId;
    const board = el("grid-board");
    board.replaceChildren();
    tiles.forEach(tile => {
        const button = document.createElement("button");
        button.className = "tile " + (tile.revealed ? "revealed" : "fog");
        button.dataset.tileId = tile.id;
        const edge = getNeighbors(tile.id).some(id => tiles[id].revealed);
        const blocked = !tile.revealed && isBlocked(tile);
        let label = "未探索";
        if (!tile.revealed) {
            button.disabled = !edge || blocked || Boolean(targetMode) || isGameOver;
            if (edge && !blocked) {
                button.classList.add("revealed-edge");
                button.appendChild(icon("edge"));
                label = "可探索";
            }
            if (blocked && edge) { button.classList.add("blocked"); button.appendChild(icon("block")); label = "被怪物封锁"; }
        } else if (tile.type === "monster") {
            const monster = tile.data;
            button.classList.add("monster");
            if (monster.boss) button.classList.add("boss");
            if (targetMode) button.classList.add("target");
            const art = Object.hasOwn(MONSTER_ART, monster.name) ? MONSTER_ART[monster.name] : "demon";
            const hp = document.createElement("span");
            hp.className = "monster-hp";
            hp.append(icon("heart"), String(monster.hp));
            const atk = document.createElement("span");
            atk.className = "monster-atk";
            if (intent(monster) === 0) atk.textContent = "蓄力";
            else atk.append(icon("sword"), String(intent(monster)));
            button.append(icon(art), hp, atk);
            label = monster.name + "，生命 " + monster.hp + "，下次反击 " + intent(monster) + "。" + TRAITS[monster.trait];
        } else if (tile.type === "empty") {
            const threats = getNeighbors(tile.id).filter(id => ["monster", "trap"].includes(tiles[id].type)).length;
            const clue = document.createElement("span");
            clue.className = "clue";
            clue.dataset.count = threats;
            clue.textContent = threats || "·";
            button.appendChild(clue);
            label = "空地，四邻有 " + threats + " 个危险";
            button.disabled = true;
        } else {
            button.appendChild(icon(tile.type));
            if (["camp", "shop", "shrine", "chest", "door"].includes(tile.type)) button.classList.add("event");
            label = NAMES[tile.type];
            button.disabled = Boolean(targetMode);
        }
        if (isGameOver) button.disabled = true;
        button.title = label;
        button.setAttribute("aria-label", "第 " + (Math.floor(tile.id / GRID_SIZE) + 1) + " 行第 " + (tile.id % GRID_SIZE + 1) + " 列，" + label);
        button.onclick = () => handleTileClick(tile);
        board.appendChild(button);
    });
    if (focusedId !== undefined) board.querySelector('[data-tile-id="' + focusedId + '"]:not(:disabled)')?.focus();
}

function renderLeaderboard() {
    el("lb-list").replaceChildren();
    const records = leaderboard();
    if (!records.length) el("lb-list").textContent = "完成一次冒险后，这里会留下你的足迹。";
    records.forEach((record, index) => {
        const item = document.createElement("li");
        item.textContent = (index + 1) + ". " + (record.className || "探险者") + " · " + (record.won ? "通关" : "第 " + record.floor + " 层") + " · " + record.gold + " 金币 · " + (record.time || "");
        el("lb-list").appendChild(item);
    });
}

let cloudId = null;

function playerId() {
    let value = readStorage("daily_token", "");
    if (!/^[0-9a-f]{32}$/.test(value)) {
        const bytes = new Uint8Array(16);
        if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(bytes);
        else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        value = Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
        writeStorage("daily_token", value);
    }
    return value;
}

async function gameApi(path, options = {}) {
    if (typeof location === "undefined" || location.protocol === "file:") return null;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
        const response = await fetch("/api/game" + path, {
            ...options,
            ...(controller ? { signal: controller.signal } : {}),
            headers: { "Content-Type": "application/json" }
        });
        return response.ok ? await response.json() : null;
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function syncProfile() {
    cloudId = playerId();
    let profile = await gameApi("/profile/" + cloudId);
    if (!profile) return null;
    const localName = readStorage("daily_nickname", "");
    if (typeof localName === "string" && localName.trim() && localName.trim() !== profile.nickname) {
        const updated = await gameApi("/profile", {
            method: "PUT",
            body: JSON.stringify({ player_id: cloudId, nickname: localName.trim().slice(0, 12) })
        });
        if (updated) profile = updated;
    }
    writeStorage("daily_nickname", profile.nickname);
    return profile;
}

async function uploadSave() {
    if (!cloudId) return false;
    const save = readStorage(SAVE_KEY, null);
    if (!validSave(save)) return false;
    const result = await gameApi("/save", {
        method: "PUT",
        body: JSON.stringify({ player_id: cloudId, save })
    });
    return result !== null;
}

function playerName() {
    const saved = read("daily_nickname", "");
    if (typeof saved === "string" && saved.trim()) return saved.trim().slice(0, 12);
    const token = read("daily_token", "");
    return "旅人" + (typeof token === "string" && token.length >= 4 ? token.slice(-4) : "0000");
}

async function submitScore(won) {
    if (typeof location === "undefined" || location.protocol === "file:" || !player) return;
    try {
        const response = await fetch("/api/game/finish", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                player_name: playerName(),
                floor: player.floor,
                gold: player.gold,
                won
            })
        });
        if (response.ok) await loadServerLeaderboard();
    } catch {
        // 离线时仍保留本机榜单；服务端榜单会在下次展开时重试读取。
    }
}

async function loadServerLeaderboard() {
    if (typeof location === "undefined" || location.protocol === "file:") return;
    const section = el("server-ranking");
    section.hidden = true;
    try {
        const response = await fetch("/api/game/leaderboard");
        if (!response.ok) return;
        const records = await response.json();
        if (!Array.isArray(records) || !records.length) return;
        const list = el("server-lb-list");
        list.replaceChildren();
        records.forEach((record, index) => {
            const item = document.createElement("li");
            item.textContent = `${index + 1}. ${record.player_name} · 第 ${record.floor_reached} 层 · ${record.gold_earned} 金币 · ${record.created_at}`;
            list.appendChild(item);
        });
        section.hidden = false;
    } catch {
        // 离线时仍可查看本机记录。
    }
}

function render() {
    if (!player) return;
    const biome = ["苔痕地窖", "遗忘墓穴", "黑曜深渊"][Math.floor((player.floor - 1) / 2)];
    el("floor-name").textContent = biome + " · " + player.floor + " / " + FINAL_FLOOR + " 层";
    el("class-name").textContent = CLASSES[player.classId].name;
    el("class-portrait").dataset.class = player.classId;
    el("class-skill").textContent = CLASSES[player.classId].skill + " · " + CLASSES[player.classId].cost + " 能量";
    const bossAlive = tiles.some(tile => tile.type === "monster" && tile.data.boss);
    el("floor-goal").textContent = bossAlive ? "找到钥匙，击败守关首领，解除出口封印。" : player.floor === FINAL_FLOOR ? "黑雾之心已被击败。带上钥匙，从出口返回地面。" : "寻找钥匙与出口，按需收集补给，下一层可选择祝福。";
    el("floor-progress").replaceChildren();
    for (let floor = 1; floor <= FINAL_FLOOR; floor++) {
        const mark = document.createElement("span");
        mark.className = floor < player.floor ? "complete" : floor === player.floor ? "current" : "";
        el("floor-progress").appendChild(mark);
    }
    for (const key of ["hp", "shield", "atk", "gold"]) el("val-" + key).textContent = player[key];
    el("val-max-hp").textContent = "/" + player.maxHp;
    el("hp-meter").max = player.maxHp;
    el("hp-meter").value = player.hp;
    el("val-energy").textContent = player.energy + "/" + player.maxEnergy;
    el("key-indicator").textContent = player.hasKey ? "钥匙已获得" : "寻找钥匙";
    el("key-indicator").classList.toggle("owned", player.hasKey);
    el("explored-count").textContent = "探索 " + tiles.filter(tile => tile.revealed).length + " / 64";
    const job = CLASSES[player.classId];
    const mastery = MASTERIES[player.classId][player.mastery];
    const available = !mastery && !isGameOver && (player.hasKey || player.floor > 1);
    el("mastery-button").textContent = mastery?.name || (available ? "选择专精" : "专精预览");
    el("mastery-button").classList.toggle("available", available);
    el("skill-button").textContent = job.skill + " · " + job.cost + " 能量";
    el("skill-button").dataset.class = player.classId;
    el("skill-button").title = `${job.hp} 生命 / ${job.atk} 攻击。消耗 ${job.cost} 能量。${job.effect}当前技能强化 +${player.skillPower}`;
    el("skill-button").disabled = isGameOver || player.energy < job.cost;
    el("skill-button").setAttribute("aria-pressed", String(targetMode === "skill"));
    el("potion-button").textContent = "药水 ×" + player.potions;
    el("potion-button").title = "恢复至多 " + player.potionPower + " 生命";
    el("potion-button").disabled = isGameOver || player.potions === 0 || player.hp === player.maxHp;
    el("bomb-button").textContent = "炸弹 ×" + player.bombs;
    el("bomb-button").title = "造成 " + player.bombPower + " 穿甲伤害，无反击";
    el("bomb-button").disabled = isGameOver || player.bombs === 0;
    el("bomb-button").setAttribute("aria-pressed", String(targetMode === "bomb"));
    el("action-hint").textContent = targetMode ? "点击反色显示的敌人施放，再按一次原按钮或按 Esc 取消。" : "空地数字表示四邻危险数。敌人右上角显示下次反击；击杀恢复 1 能量。";
    el("log-msg").textContent = history[0] || "";
    el("log-msg").scrollTop = 0;
    el("history-list").replaceChildren();
    history.forEach(message => {
        const item = document.createElement("li");
        item.textContent = message;
        el("history-list").appendChild(item);
    });
    el("relic-list").replaceChildren();
    if (!player.relics.length) el("relic-list").textContent = "通往下一层时，选择一项祝福。";
    for (const key of new Set(player.relics)) {
        const badge = document.createElement("span");
        badge.className = "relic";
        badge.textContent = RELICS[key].name + " ×" + player.relics.filter(value => value === key).length;
        badge.title = RELICS[key].desc;
        el("relic-list").appendChild(badge);
    }
    renderBoard();
    renderLeaderboard();
}

function showHelp() {
    targetMode = null;
    showModal("探索者手册", "目标：走完六层，在第 3、6 层击败首领后带钥匙离开。\n\n探索：点击标有菱形的迷雾格，再次点击发现的物品或事件。空地上的数字表示上下左右的怪物与陷阱总数。已发现的怪物会封锁四邻迷雾。\n\n战斗：你先攻击，敌人存活才会反击。右上角是下一次反击伤害；蓄力回合不造成伤害。只有被攻击的敌人行动。技能和炸弹穿甲且无反击，喝药不会触发敌人行动。\n\n成长：击杀恢复 1 能量；进入新楼层回满能量并恢复至多 5 生命。药水存入背包，金币可用于交易或献祭。营地和祭坛每层各使用一次，祝福效果可叠加。", [{ label: "继续冒险", action: () => { closeModal(); render(); } }]);
}

window.addEventListener("DOMContentLoaded", () => {
    document.querySelector("body").querySelectorAll("[data-icon]").forEach(node => drawIcon(node, node.dataset.icon));
    el("daily-entry").onclick = el("daily-button").onclick = () => location.assign("/static/daily.html");
    el("skill-button").onclick = useSkill;
    el("mastery-button").onclick = showMastery;
    el("potion-button").onclick = usePotion;
    el("bomb-button").onclick = selectBomb;
    el("help-button").onclick = showHelp;
    el("restart-button").onclick = () => showClassSelection(true);
    document.querySelector(".journal").ontoggle = event => {
        if (event.target.open) loadServerLeaderboard();
    };
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && targetMode) { targetMode = null; render(); }
        if (event.key === "Tab" && !el("game-modal").hidden) {
            const buttons = [...el("modal-actions").querySelectorAll("button:not(:disabled)")];
            if (el("game-modal").dataset.mode === "classes") buttons.push(el("daily-entry"));
            const index = buttons.indexOf(document.activeElement);
            const next = event.shiftKey ? (index <= 0 ? buttons.length - 1 : index - 1) : (index + 1) % buttons.length;
            if (buttons.length) { event.preventDefault(); buttons[next].focus(); }
        }
    });
    const localSave = readStorage(SAVE_KEY, null);
    const restore = (save, synced) => {
        renderLeaderboard();
        if (validSave(save)) {
            player = save.player;
            tiles = save.tiles;
            isGameOver = save.isGameOver;
            pending = save.pending;
            history = save.history.slice(0, 12);
            render();
            el("save-status").textContent = synced ? "已同步云端存档" : "已恢复上一次冒险";
            if (isGameOver) showEnding();
            else if (pending) showEvent();
        } else {
            if (localSave || storageFailed) el("save-status").textContent = "存档无法读取，可以开启新的冒险。";
            showClassSelection();
        }
    };
    if (typeof location === "undefined" || location.protocol === "file:") {
        restore(localSave, false);
        return;
    }
    (async () => {
        const profile = await syncProfile();
        let save = localSave;
        if (profile) {
            const remote = await gameApi("/save/" + cloudId);
            if (remote?.has_save && validSave(remote.save)) {
                const localTime = validSave(localSave) && Number.isFinite(localSave.savedAt) ? localSave.savedAt : 0;
                const cloudTime = Number.isFinite(remote.save.savedAt) ? remote.save.savedAt : 0;
                if (cloudTime >= localTime) {
                    save = remote.save;
                    writeStorage(SAVE_KEY, save);
                } else {
                    await uploadSave();
                }
            } else if (validSave(localSave)) {
                await uploadSave();
            }
        }
        restore(save, Boolean(profile));
    })();
});
