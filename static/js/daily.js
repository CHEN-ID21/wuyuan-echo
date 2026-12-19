"use strict";

const el = id => document.getElementById(id);
const labels = { empty: "空地", wall: "石墙", gold: "金币", chest: "宝箱", trap: "陷阱", key: "钥匙", door: "出口" };
const result = el("result");
const pursuit = new URLSearchParams(location.search).get("mode") !== "classic";
const saveKey = pursuit ? "dungeon_hunt_v1" : "dungeon_daily_v1";
let board, run, rankingRequest = 0;

function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function store(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 仍可在当前页面挑战 */ }
}

function newToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
}

const savedToken = read("daily_token");
const token = /^[0-9a-f]{32}$/.test(savedToken) ? savedToken : newToken();
store("daily_token", token);

function draw(node, name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(svg.namespaceURI, "use");
    use.setAttribute("href", "/static/assets/icons.svg#" + name);
    svg.append(use);
    node.append(svg);
}

async function request(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
        const response = await fetch("/api/daily" + url, { ...options, signal: controller.signal });
        if (response.status === 409) throw new Error("今日地图已更新，请刷新页面。");
        if (response.status === 422) {
            const { detail } = await response.json();
            throw new Error(typeof detail === "string" ? detail : "路线或昵称无效，请检查后重试。");
        }
        if (!response.ok) throw new Error("服务暂时不可用，请稍后重试。");
        return await response.json();
    } catch (error) {
        if (error.name === "AbortError" || error instanceof TypeError) throw new Error("连接失败，请稍后重试。");
        throw error;
    } finally { clearTimeout(timeout); }
}

async function syncNickname() {
    if (location.protocol === "file:") return;
    try {
        let response = await fetch(`/api/game/profile/${token}`);
        if (!response.ok) return;
        let profile = await response.json();
        const localName = read("daily_nickname");
        if (typeof localName === "string" && localName.trim() && localName.trim() !== profile.nickname) {
            const updated = await fetch("/api/game/profile", {
                method: "PUT", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ player_id: token, nickname: localName.trim().slice(0, 12) })
            });
            if (updated.ok) profile = await updated.json();
        }
        el("nickname").value = profile.nickname;
        store("daily_nickname", profile.nickname);
    } catch {
        // 离线时继续沿用本机昵称。
    }
}

function newRun() {
    return {
        path: [], position: board.start, hp: board.hp, gold: 0, key: false,
        visited: new Set([board.start]), ended: false, won: false, posted: false,
        note: "从左下角出发，点击绿框格或按方向键移动。"
    };
}

function canMove(to) {
    if (pursuit) return (armed ? run.skills : run.moves).includes(to);
    if (run.ended || !Number.isInteger(to) || to < 0 || to >= 64) return false;
    const from = run.position;
    const distance = Math.abs((to % 8) - (from % 8)) + Math.abs(Math.floor(to / 8) - Math.floor(from / 8));
    return distance === 1 && board.cells[to] !== "wall" && (board.cells[to] !== "door" || run.key);
}

function advance(to) {
    if (!canMove(to)) return false;
    const kind = board.cells[to];
    run.path.push(to);
    run.position = to;
    run.note = run.key ? "钥匙在手，记得留足到达出口的步数。" : "先找到钥匙，再前往右上角的出口。";
    if (!run.visited.has(to)) {
        run.visited.add(to);
        if (kind === "trap") {
            run.hp--;
            run.note = "踩中陷阱，生命 −1。这一格现在安全了。";
        } else if (kind === "key") {
            run.key = true;
            run.note = "拿到钥匙！右上角的出口已开启。";
        } else if (board.rewards[kind]) {
            run.gold += board.rewards[kind];
            run.note = "拾取" + labels[kind] + "，金币 +" + board.rewards[kind] + "。";
        }
    }
    run.won = kind === "door";
    run.ended = run.won || run.hp === 0 || run.path.length === board.steps;
    return true;
}

function persist() {
    store(saveKey, { day: board.day, path: run.path, role: run.role, posted: run.posted });
}

function move(to) {
    if (pursuit) {
        if (canMove(to)) playHunt(run.role, [...run.path, { to, skill: armed }]);
        return;
    }
    if (!advance(to)) return;
    persist();
    render();
    if (run.ended) showResult();
}

function render() {
    const remaining = pursuit ? run.left : board.steps - run.path.length;
    el("steps").textContent = remaining;
    el("steps").classList.toggle("danger", remaining <= 4);
    el("hp").textContent = run.hp;
    el("gold").textContent = run.gold;
    el("key").textContent = pursuit ? `印记 ${run.seals.length}/3` : run.key ? "已获得" : "未获得";
    el("message").textContent = run.note;
    if (run.ended) {
        el("message").textContent = run.won ? "已成功逃离。" : "本次挑战已结束。";
        addAction("查看结算", showResult);
    }
    if (pursuit) renderHunt();
    board.cells.forEach((kind, id) => {
        const cell = el("map").children[id];
        const current = run.position === id;
        const visited = run.visited.has(id);
        cell.className = "tile " + (current ? "current" : visited ? "visited" : kind);
        if (kind === "door" && run.key) cell.classList.add("open");
        cell.replaceChildren();
        if (current) draw(cell, "traveler");
        else if (!visited && kind !== "empty") draw(cell, pursuit ? (huntIcons[kind] || kind) : kind);
        cell.disabled = !canMove(id);
        const title = current ? "你的位置" : visited ? "已走过" : labels[kind];
        cell.title = kind === "door" && !run.key ? (pursuit ? "需要两枚印记" : "需要钥匙") : title;
        if (pursuit) renderDanger(cell, id);
        cell.setAttribute("aria-label", `第 ${1 + Math.floor(id / 8)} 行第 ${1 + id % 8} 列，${cell.title}`);
    });
}

function addAction(label, action) {
    const button = document.createElement("button");
    button.textContent = label;
    button.onclick = action;
    el("message").append(button);
}

function restart(role = run?.role) {
    if (!board || busy) return;
    if (!run.ended && run.path.length && !confirm("放弃当前路线，从起点重新挑战？")) return;
    result.close();
    if (pursuit) {
        playHunt(role, []);
        window.scrollTo(0, 0);
        return;
    }
    run = newRun();
    persist();
    render();
    window.scrollTo(0, 0);
}

function showResult() {
    const left = pursuit ? run.left : board.steps - run.path.length;
    const score = pursuit ? run.score : run.gold + left * 3 + run.hp * 5;
    el("result-title").textContent = run.won ? "成功逃离 · " + score + " 分" : run.hp ? "步数耗尽" : "生命耗尽";
    el("breakdown").textContent = run.won
        ? `金币 ${run.gold} 分 · 余步 ${left * 3} 分 · 生命 ${run.hp * 5} 分`
        : "只有带钥匙走到出口才能上榜。试试另一条路，同一格的陷阱只会触发一次。";
    if (pursuit) {
        if (run.won && run.seals.length === 3) el("breakdown").textContent += " · 三印 60 分";
        if (!run.won) el("breakdown").textContent = run.hp
            ? "下次试试先拿沙漏印记，增加 4 步。"
            : "下一步的伤害会标在格子上。尝试绕路，或用技能穿越危险区域。";
    }
    el("submit-score").hidden = !run.won || run.posted;
    el("nickname").value = read("daily_nickname") || "旅人" + token.slice(-4);
    el("feedback").textContent = run.posted ? "成绩已提交。" : "";
    if (!result.open) result.showModal();
}

async function submit(event) {
    event.preventDefault();
    if (!run.won || run.posted || el("send").disabled) return;
    const nickname = el("nickname").value.trim();
    el("send").disabled = el("retry").disabled = true;
    el("feedback").textContent = "正在核对路线…";
    const current = run;
    try {
        const data = await request(pursuit ? "/hunt/finish" : "/finish", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ day: board.day, path: run.path, role: run.role, token, nickname })
        });
        store("daily_nickname", nickname);
        fetch("/api/game/profile", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ player_id: token, nickname })
        }).catch(() => {});
        if (current === run) {
            run.posted = true;
            persist();
            el("submit-score").hidden = true;
            el("feedback").textContent = (data.improved ? "刷新个人纪录！" : "已保留更高或相同成绩。") +
                `今日最佳 ${data.mine.score} 分，位列第 ${data.mine.rank} 名。`;
        }
        loadRanking();
    } catch (error) {
        if (current === run) el("feedback").textContent = error.message;
    } finally {
        el("send").disabled = el("retry").disabled = false;
    }
}

async function loadRanking() {
    const active = ++rankingRequest;
    el("rank-status").textContent = "正在读取…";
    try {
        const data = await request(pursuit ? "/ranking?pursuit=true" : "/ranking", { headers: { "X-Daily-Token": token } });
        if (active !== rankingRequest) return;
        el("scores").replaceChildren();
        el("personal").textContent = "";
        if (board && data.day !== board.day) {
            el("rank-status").textContent = "今日挑战已更新，请刷新页面。";
            el("message").textContent = "已过零点。";
            addAction("进入今日地图", () => location.reload());
            return;
        }
        if (data.mine) el("personal").textContent = `我的最佳 · ${data.mine.score} 分 · 第 ${data.mine.rank} 名`;
        el("rank-status").textContent = data.entries.length ? "每个浏览器取最高分，展示前十名。" : "还没有人上榜，等你第一个逃出迷宫。";
        for (const entry of data.entries) {
            const li = document.createElement("li");
            li.classList.toggle("mine", entry.tag === data.mine?.tag);
            for (const [tag, text] of [["b", entry.rank], ["span", entry.nickname], ["small", entry.steps + " 步"], ["b", entry.score + " 分"]]) {
                const node = document.createElement(tag);
                node.textContent = text;
                li.append(node);
            }
            el("scores").append(li);
        }
    } catch (error) {
        if (active === rankingRequest) el("rank-status").textContent = error.message;
    }
}

async function init() {
    setupMode();
    try {
        board = await request(pursuit ? "/hunt" : "");
    } catch (error) {
        el("message").textContent = error.message;
        addAction("重新连接", () => location.reload());
        return;
    }
    el("date").textContent = board.day.replaceAll("-", " / ");
    el("restart").disabled = false;
    await syncNickname();
    const save = read(saveKey);
    board.cells.forEach((_, id) => {
        const cell = document.createElement("button");
        cell.onclick = () => move(id);
        el("map").append(cell);
    });
    loadRanking();
    if (pursuit) {
        const resume = save?.day === board.day && Object.hasOwn(roles, save.role) && Array.isArray(save.path);
        await playHunt(resume ? save.role : "ranger", resume ? save.path : [], resume && save.posted);
        return;
    }
    run = newRun();
    if (save?.day === board.day && Array.isArray(save.path)) {
        if (!save.path.every(advance)) run = newRun();
        else run.posted = run.won && save.posted === true;
    }
    render();
    if (run.won && !run.posted) showResult();
}

document.querySelectorAll("[data-icon]").forEach(node => draw(node, node.dataset.icon));
el("restart").onclick = el("retry").onclick = () => restart();
el("refresh").onclick = loadRanking;
el("submit-score").onsubmit = submit;
el("review").onclick = () => result.close();
el("to-ranking").onclick = () => {
    result.close();
    el("ranking").scrollIntoView({ block: "nearest" });
};
document.addEventListener("keydown", event => {
    if (!run || run.ended || result.open || event.ctrlKey || event.altKey || event.metaKey) return;
    const delta = { ArrowUp: -8, ArrowDown: 8, ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (pursuit && event.code === "Space" && !event.target.matches("button, a, summary")) {
        event.preventDefault();
        if (!event.repeat) togglePower();
    } else if (delta) {
        event.preventDefault();
        if (!event.repeat) move(run.position + delta * (pursuit && armed && run.role === "ranger" ? 2 : 1));
    }
});
init();
