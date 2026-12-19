"use strict";

const roles = {
    ranger: { skill: "闪跃", icon: "leap", note: "直线跳两格，可越过石墙和危险。只结算落点。", hint: "直线跨两格" },
    guardian: { skill: "壁垒", icon: "shield", note: "连续两步免伤，每抵消 1 点伤害获得 10 金币。", hint: "两步免伤，格挡换金" },
    mage: { skill: "凝时", icon: "hourglass", note: "冻结追影与守望者四步，仍会触发陷阱。", hint: "冻结双影四步" }
};
const huntIcons = { life: "heart", sand: "hourglass", spark: "energy", eye: "abyss" };
let armed = false;
let busy = false;

function setupMode() {
    document.querySelectorAll(".hunt").forEach(node => node.hidden = !pursuit);
    document.querySelectorAll(".classic").forEach(node => node.hidden = pursuit);
    if (!pursuit) {
        el("mode-title").textContent = "雾中寻金";
        el("switch-mode").href = "?mode=hunt";
        el("switch-mode").textContent = "双影追猎";
        return;
    }
    document.title = "每日挑战 · 双影追猎";
    document.body.classList.add("pursuit");
    el("objective").textContent = "双印开门，三印加分";
    el("objective-icon").replaceChildren();
    draw(el("objective-icon"), "shrine");
    document.querySelector(".rank-header h2").textContent = "追猎日榜";
    document.querySelector(".formula").textContent = "金币 + 余步 × 3 + 生命 × 5 + 三印奖励";
    Object.assign(labels, { life: "生命祭坛 +2", sand: "沙漏祭坛 +4 步", spark: "灵火祭坛 +1 次技能", eye: "守望者" });
    el("power").onclick = togglePower;
    for (const button of document.querySelectorAll("[data-role]")) {
        button.onclick = () => {
            if (!run || run.role !== button.dataset.role) restart(button.dataset.role);
        };
    }
}

async function playHunt(role, path, posted = false) {
    if (busy) return;
    busy = true;
    try {
        const state = await request("/hunt/play", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ day: board.day, role, path })
        });
        run = { ...state, path, role, posted: state.won && posted === true,
            key: state.seals.length >= 2, visited: new Set(state.visited) };
        armed = false;
        persist();
        render();
        if (run.ended && !run.posted) showResult();
    } catch (error) {
        el("message").textContent = error.message;
        addAction("刷新", () => location.reload());
    } finally { busy = false; }
}

function togglePower() {
    if (!run || busy || !run.skills.length) return;
    armed = !armed;
    render();
}

function renderHunt() {
    const job = roles[run.role];
    for (const button of document.querySelectorAll("[data-role]")) {
        button.setAttribute("aria-pressed", String(run.role === button.dataset.role));
    }
    for (const seal of ["life", "spark", "sand"]) {
        el(seal).classList.toggle("lit", run.seals.includes(seal));
    }
    el("role-note").textContent = job.note;
    const button = el("power");
    button.disabled = !run.skills.length;
    button.setAttribute("aria-pressed", String(armed));
    button.replaceChildren();
    draw(button, job.icon);
    button.append(armed ? "取消施放" : job.skill + " ×" + run.energy);
    el("power-note").textContent = run.effect ? job.skill + "还剩 " + run.effect + " 步"
        : armed ? "选择落点施放" : job.hint;
    if (!run.ended && !run.path.length && !armed) {
        el("message").textContent = "从左下角出发，点亮两座祭坛后前往右上角。";
    }
    const chase = run.sleep ? "追影休眠 " + run.sleep + " 步" : "追影将扑向标记格";
    const sweep = run.path.length % 2 ? "斜线" : "十字";
    el("forecast").textContent = run.ended ? "本轮已结束。" : covering("mage") ? "双影被冻结，注意沿途陷阱。"
        : covering("guardian") ? "壁垒生效，伤害会转为金币。"
        : chase + "，守望者攻击" + sweep + "。";
}

function covering(role) {
    return run.role === role && (run.effect > 0 || armed);
}

function renderDanger(cell, id) {
    if (run.ended) return;
    if (run.ghost === id && run.position !== id) {
        if (cell.childElementCount) cell.classList.add("occupied");
        cell.classList.add("ghost");
        draw(cell, "ghost");
        cell.title += " · 追影";
    }
    const trap = board.cells[id] === "trap" && !run.visited.has(id);
    const harm = (covering("mage") ? 0 : run.threats[id] || 0) + Number(trap);
    if (harm && run.position !== id) {
        const blocked = covering("guardian");
        const badge = document.createElement("span");
        badge.className = "threat";
        badge.textContent = blocked ? "+" + harm * 10 : "−" + harm;
        cell.classList.add(blocked ? "protected" : "danger-zone");
        cell.append(badge);
        cell.title += blocked ? " · 格挡获得 " + harm * 10 + " 金币" : " · 生命 −" + harm;
    }
    if (run.nextGhost === id && !covering("mage") && id !== run.position) {
        cell.classList.add("pounce");
        cell.title += " · 追影落点";
    }
}
