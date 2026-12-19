const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../static/js/dungeon.js'), 'utf8');

function game(storage = new Map()) {
    const elements = new Map();
    let ready;
    class Element {
        constructor() { this.children = []; this.dataset = {}; this.hidden = false; this.isConnected = true; this.classList = { add() {}, toggle() {} }; }
        replaceChildren(...children) { this.children = children; }
        append(...children) { this.children.push(...children); }
        appendChild(child) { this.append(child); }
        setAttribute() {}
        focus() { document.activeElement = this; }
        querySelector() { return null; }
        querySelectorAll() { return this.children.filter(child => !child.disabled); }
    }
    const document = {
        getElementById(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
        querySelector(id) { return this.getElementById(id); },
        createElement() { return new Element(); },
        addEventListener() {},
        activeElement: null
    };
    document.getElementById('game-modal').hidden = true;
    const context = vm.createContext({
        document, console, assert,
        window: { addEventListener(name, fn) { ready = fn; } },
        localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
    });
    vm.runInContext(source, context);
    const run = code => vm.runInContext(code, context);
    run(`
        function fixture(type, data = null, id = 28) {
            tiles = Array.from({length: 64}, (_, id) => ({id, revealed: false, type: 'empty', data: null}));
            tiles[27].revealed = true;
            Object.assign(tiles[id], {type, data, revealed: true});
            pending = null;
            targetMode = null;
            closeModal();
            return tiles[id];
        }
        function enemy(trait = 'normal', hp = 20, atk = 5) {
            return {name: 'Test enemy', icon: 'M', hp, maxHp: hp, atk, trait, turn: 0, boss: false};
        }
    `);
    return {run, ready: () => ready(), storage};
}

test('all classes and floors retain unique keys, doors, events and safe starting tiles', () => {
    const {run} = game();
    run(`
        for (const classId of Object.keys(CLASSES)) {
            startNewGame(classId);
            for (let floor = 1; floor <= 6; floor++) {
                player.floor = floor;
                for (let repeat = 0; repeat < 50; repeat++) {
                    generateFloor();
                    assert.equal(tiles.length, 64);
                    assert(tiles.every((tile, id) => tile.id === id));
                    assert.equal(tiles.filter(tile => tile.revealed).length, 5);
                    assert(tiles.filter(tile => tile.revealed).every(tile => tile.type === 'empty'));
                    for (const type of ['key','door','shop','camp','shrine']) assert.equal(tiles.filter(tile => tile.type === type).length, 1);
                    assert.equal(tiles.filter(tile => tile.data?.boss).length, floor % 3 === 0 ? 1 : 0);
                    assert(validSave({version: 3, player, tiles, pending: null, history: [], isGameOver: false}));
                }
            }
        }
    `);
});

test('fog adjacency, monster blockade, clues and traps enforce exploration rules', () => {
    const {run} = game();
    run(`
        startNewGame();
        fixture('monster', enemy());
        handleTileClick(tiles[0]);
        assert.equal(tiles[0].revealed, false);
        handleTileClick(tiles[29]);
        assert.equal(tiles[29].revealed, false);
        handleTileClick(tiles[19]);
        assert.equal(tiles[19].revealed, true);
        Object.assign(tiles[26], {type: 'trap', revealed: false});
        player.shield = 0;
        const hp = player.hp;
        handleTileClick(tiles[26]);
        assert.equal(player.hp, hp - 3);
        assert.equal(tiles[26].type, 'empty');
        handleTileClick(tiles[26]);
        assert.equal(player.hp, hp - 3);
    `);
});

test('armor, charge and rage match their displayed retaliation and kills grant rewards once', () => {
    const {run} = game();
    run(`
        startNewGame();
        player.shield = 0;
        let tile = fixture('monster', enemy('armor'));
        handleTileClick(tile);
        assert.equal(tile.data.hp, 18);
        assert.equal(player.hp, 27);
        tile = fixture('monster', enemy('charge'));
        handleTileClick(tile);
        assert.equal(player.hp, 27);
        assert.equal(intent(tile.data), 10);
        handleTileClick(tile);
        assert.equal(player.hp, 17);
        tile = fixture('monster', enemy('rage', 10, 2));
        player.atk = 6;
        handleTileClick(tile);
        assert.equal(player.hp, 15);
        assert.equal(intent(tile.data), 5);
        player.lifeSteal = 2;
        player.energy = 0;
        const gold = player.gold;
        handleTileClick(tile);
        assert.equal(player.hp, 17);
        assert.equal(player.energy, 1);
        assert.equal(player.gold, gold + 4);
        handleTileClick(tile);
        assert.equal(player.gold, gold + 4);
    `);
});

test('skills, targeting cancellation and consumables spend resources only on a valid use', () => {
    const {run} = game();
    run(`
        startNewGame('guardian');
        useSkill();
        assert.equal(player.energy, 1);
        assert.equal(player.shield, 15);
        useSkill();
        assert.equal(player.shield, 15);
        usePotion();
        assert.equal(player.potions, 1);
        player.hp -= 3;
        usePotion();
        assert.equal(player.hp, player.maxHp);
        assert.equal(player.potions, 0);
        startNewGame('ranger');
        let tile = fixture('monster', enemy('armor'));
        const hp = player.hp;
        useSkill(); useSkill();
        assert.equal(targetMode, null);
        assert.equal(player.energy, 3);
        useSkill(); handleTileClick(tiles[0]);
        assert.equal(player.energy, 3);
        handleTileClick(tile);
        assert.equal(tile.data.hp, 11);
        assert.equal(player.hp, hp);
        assert.equal(player.energy, 1);
        selectBomb(); handleTileClick(tile);
        assert.equal(tile.type, 'empty');
        assert.equal(player.bombs, 0);
        startNewGame('mage');
        fixture('monster', enemy());
        Object.assign(tiles[29], {type: 'monster', revealed: true, data: enemy()});
        useSkill();
        assert.equal(tiles[28].data.hp, 13);
        assert.equal(tiles[29].data.hp, 13);
        assert.equal(player.energy, 0);
        assert.equal(player.hp, player.maxHp);
    `);
});

test('shopping checks funds and single-use events cannot grant rewards twice', () => {
    const {run} = game();
    run(`
        startNewGame();
        handleTileClick(fixture('shop'));
        buyItem(1);
        assert.equal(player.bombs, 1);
        assert.equal(player.gold, 12);
        buyItem(0);
        assert.equal(player.gold, 2);
        assert.equal(player.potions, 2);
        buyItem(0);
        assert.equal(player.gold, 2);
        leaveEvent();
        assert.equal(tiles[28].type, 'shop');
        handleTileClick(fixture('camp'));
        const shield = player.shield;
        const campChoice = el('modal-actions').children[1].onclick;
        campChoice(); campChoice();
        assert.equal(player.shield, shield + 8);
        assert.equal(tiles[28].type, 'empty');
        handleTileClick(fixture('shrine'));
        const hp = player.hp;
        const atk = player.atk;
        const shrineChoice = el('modal-actions').children[0].onclick;
        shrineChoice(); shrineChoice();
        assert.equal(player.hp, hp - 6);
        assert.equal(player.atk, atk + 2);
    `);
});

test('floor transitions offer three persistent blessings and end at the final sealed exit', () => {
    const {run} = game();
    run(`
        startNewGame();
        for (let floor = 1; floor < 6; floor++) {
            const door = fixture('door');
            handleTileClick(door);
            assert.equal(pending, null);
            player.hasKey = true;
            handleTileClick(door);
            assert.equal(pending.type, 'upgrade');
            assert.equal(new Set(pending.choices).size, 3);
            const key = pending.choices[0];
            chooseUpgrade(key); chooseUpgrade(key);
            assert.equal(player.floor, floor + 1);
            assert.equal(player.relics.length, floor);
            assert.equal(player.energy, player.maxEnergy);
        }
        const door = fixture('door');
        player.hasKey = true;
        Object.assign(tiles[29], {type: 'monster', data: {...enemy('charge', 1), boss: true}, revealed: true});
        handleTileClick(door);
        assert.equal(isGameOver, false);
        handleTileClick(tiles[29]);
        handleTileClick(door);
        assert.equal(player.won, true);
        assert.equal(isGameOver, true);
        assert.equal(leaderboard().length, 1);
        endRun(true);
        assert.equal(leaderboard().length, 1);
    `);
});

test('death by trap finishes once, and the previous leaderboard format remains readable', () => {
    const {run} = game(new Map([['dungeon_lb', JSON.stringify([{floor: 9, gold: 50, time: 'old'}])]]));
    run(`
        startNewGame();
        fixture('empty');
        Object.assign(tiles[26], {type: 'trap', revealed: false});
        player.hp = 1;
        player.shield = 0;
        handleTileClick(tiles[26]);
        assert.equal(player.hp, 0);
        assert.equal(isGameOver, true);
        assert.equal(leaderboard().length, 2);
        endRun(false);
        assert.equal(leaderboard().length, 2);
    `);
});

test('reload resumes an unchosen blessing without rerolling and corrupted storage is recoverable', () => {
    const original = game();
    original.run(`startNewGame('ranger'); player.hasKey = true; handleTileClick(fixture('door'));`);
    const saved = original.storage.get('dungeon_run_v3');
    const restored = game(original.storage);
    restored.ready();
    restored.run(`assert.equal(pending.type, 'upgrade'); assert.equal(el('game-modal').hidden, false); assert(validSave(readStorage(SAVE_KEY, null)));`);
    assert.equal(original.storage.get('dungeon_run_v3'), saved);
    const broken = game(new Map([['dungeon_run_v3', '{'], ['dungeon_lb', 'null']]));
    broken.ready();
    broken.run(`assert.equal(player, null); startNewGame(); assert.equal(player.hp, 32);`);
    const unavailable = game();
    unavailable.run(`localStorage.setItem = () => { throw new Error('full'); }; startNewGame(); assert.equal(player.hp, 32); assert(storageFailed);`);
});

test('first key unlocks one persistent class-specific mastery', () => {
    const a = game();
    a.run(`
        startNewGame('guardian');
        handleTileClick(fixture('key'));
        const options = el('modal-actions').children;
        options[0].onclick();
        options[1].onclick();
        assert.equal(player.mastery, 'thorns');
        assert.equal(validSave(readStorage(SAVE_KEY, null)), true);
    `);
    const b = game(a.storage);
    b.ready();
    b.run(`
        assert.equal(player.mastery, 'thorns');
        const tile = fixture('monster', enemy('normal', 8, 5));
        handleTileClick(tile);
        assert.equal(tile.type, 'empty');
        assert.equal(player.shield, 1);
        assert.equal(player.kills, 1);
        startNewGame();
        assert.equal(player.mastery, undefined);
        player.mastery = 'grace';
        player.hp -= 8;
        useSkill();
        assert.equal(player.hp, player.maxHp - 3);
    `);
});

test('ranger chooses between skill refunds and a secondary target', () => {
    game().run(`
        startNewGame('ranger');
        player.mastery = 'hunt';
        let primary = fixture('monster', enemy('normal', 7));
        useSkill();
        handleTileClick(primary);
        assert.equal(player.energy, 3);
        startNewGame('ranger');
        player.mastery = 'volley';
        primary = fixture('monster', enemy());
        Object.assign(tiles[29], {type:'monster', revealed:true, data:enemy('armor', 5)});
        Object.assign(tiles[30], {type:'monster', revealed:true, data:enemy('normal', 8)});
        useSkill();
        handleTileClick(primary);
        assert.equal(primary.data.hp, 11);
        assert.equal(tiles[29].type, 'empty');
        assert.equal(tiles[30].data.hp, 8);
    `);
});

test('mage drains life per target or spends life safely for stronger spells', () => {
    game().run(`
        startNewGame('mage');
        player.mastery = 'siphon';
        player.hp = 5;
        fixture('monster', enemy());
        Object.assign(tiles[29], {type:'monster', revealed:true, data:enemy()});
        useSkill();
        assert.equal(player.hp, 9);
        startNewGame('mage');
        player.mastery = 'eclipse';
        player.hp = 6;
        const target = fixture('monster', enemy());
        useSkill();
        assert.equal(target.data.hp, 8);
        assert.equal(player.hp, 3);
        player.energy = 3;
        useSkill();
        assert.equal(target.data.hp, 1);
        assert.equal(player.hp, 3);
    `);
});
