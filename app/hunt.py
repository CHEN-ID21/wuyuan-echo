"""双影追猎。地图由日期决定，预警、移动和榜单结算共用同一套规则。"""
from collections import deque
from functools import lru_cache
from itertools import permutations
from random import Random
from typing import Literal

from pydantic import BaseModel, Field, StrictBool, StrictInt

from app.daily import EXIT, START, SIZE, REWARDS, Finish

Role = Literal["ranger", "guardian", "mage"]
SEALS = ("life", "sand", "spark")
TURNS = 24
BLOCKED = {"wall", "eye"}


class Board(BaseModel):
    day: str
    cells: list[str]
    spawn: int


class Action(BaseModel):
    to: StrictInt = Field(ge=0, lt=64)
    skill: StrictBool = False


class Moves(BaseModel):
    day: str
    role: Role
    path: list[Action] = Field(max_length=TURNS + 4)


class Submission(Finish):
    role: Role
    path: list[Action] = Field(min_length=1, max_length=TURNS + 4)


def neighbors(pos, distance=1):
    y, x = divmod(pos, SIZE)
    for row, col in ((y - distance, x), (y, x + distance), (y, x - distance), (y + distance, x)):
        if 0 <= row < SIZE and 0 <= col < SIZE:
            yield row * SIZE + col


def route(cells, start, end):
    queue = deque([(start, [])])
    seen = {start}
    while queue:
        pos, path = queue.popleft()
        if pos == end:
            return path
        for n in neighbors(pos):
            if n not in seen and cells[n] not in BLOCKED and (n != EXIT or end == EXIT):
                seen.add(n)
                queue.append((n, path + [n]))
    return None


def gaze(cells, turn):
    y, x = divmod(cells.index("eye"), SIZE)
    directions = ((1, 0), (-1, 0), (0, 1), (0, -1)) if turn % 2 == 0 else (
        (1, 1), (1, -1), (-1, 1), (-1, -1))
    for dy, dx in directions:
        for length in range(1, 5):
            row, col = y + dy * length, x + dx * length
            pos = row * SIZE + col
            if not (0 <= row < SIZE and 0 <= col < SIZE) or cells[pos] == "wall":
                break
            yield pos


class Hunt:
    def __init__(self, board, role):
        self.board = board
        self.role = role
        self.pos = START
        self.visited = {START}
        self.turn = self.gold = self.effect = self.sleep = 0
        self.hp, self.energy, self.left = 4, 2, TURNS
        self.seals = []
        self.ghost = board.spawn
        self.won = False
        self.note = "点亮任意两座祭坛，从右上角逃离。红色预警格会受伤。"

    @property
    def ended(self):
        return self.won or self.hp <= 0 or self.left <= 0

    def targets(self, skill=False):
        if self.ended or (skill and (not self.energy or self.effect)):
            return []
        distance = 2 if skill and self.role == "ranger" else 1
        return [n for n in neighbors(self.pos, distance)
                if self.board.cells[n] not in BLOCKED and (n != EXIT or len(self.seals) >= 2)]

    def forecast(self):
        # 追影锁定玩家移动前的位置。此回合预警确定后不会再追踪落点。
        if self.effect and self.role == "mage":
            return self.ghost, {}
        threats = {tile: 1 for tile in gaze(self.board.cells, self.turn)}
        ghost = self.ghost
        if not self.sleep:
            chase = route(self.board.cells, ghost, self.pos)
            if chase:
                ghost = chase[0]
            for n in {ghost, self.ghost}:
                threats[n] = threats.get(n, 0) + 2
        return ghost, threats

    def move(self, action):
        dest = action.to
        if dest not in self.targets(action.skill):
            raise ValueError("该落点、技能或移动时机无效。")
        notes = []
        if action.skill:
            self.energy -= 1
            self.effect = {"guardian": 2, "mage": 4, "ranger": 0}[self.role]
            notes.append({"guardian": "壁垒", "mage": "凝时", "ranger": "闪跃"}[self.role])
        ghost, threats = self.forecast()
        damage = threats.get(dest, 0)
        if self.sleep:
            self.sleep -= 1
        elif damage >= 2:
            self.sleep, self.ghost = 3, self.board.spawn
            notes.append("追影退散 3 步")
        else:
            self.ghost = ghost
        self.turn += 1
        self.left -= 1
        self.pos = dest
        kind = self.board.cells[dest]
        if dest not in self.visited:
            self.visited.add(dest)
            if kind in SEALS:
                self.seals.append(kind)
                if kind == "life":
                    healed = min(5 - self.hp, 2)
                    self.hp += healed
                    notes.append(f"生命 +{healed}")
                elif kind == "sand":
                    self.left += 4
                    notes.append("步数 +4")
                else:
                    self.energy += 1
                    notes.append("技能 +1 次")
                if len(self.seals) == 2:
                    notes.append("出口已开")
                if len(self.seals) == 3:
                    notes.append("三印齐聚 +60 分")
            elif kind == "trap":
                damage += 1
                notes.append("触发陷阱")
            elif kind in REWARDS:
                self.gold += REWARDS[kind]
                notes.append(f"金币 +{REWARDS[kind]}")
        if damage and self.effect and self.role == "guardian":
            self.gold += 10 * damage
            notes.append(f"格挡换金 +{10 * damage}")
        elif damage:
            self.hp = max(0, self.hp - damage)
            notes.append(f"生命 −{damage}")
        self.effect = max(0, self.effect - 1)
        self.won = dest == EXIT and self.hp > 0
        self.note = " · ".join(notes) or ("出口已开，集齐三印可再得 60 分。" if len(self.seals) == 2
                                       else "留意追影和守望者的下一次攻击。")

    def state(self):
        ghost, threats = self.forecast()
        return dict(position=self.pos, visited=sorted(self.visited), left=self.left, gold=self.gold,
                    hp=self.hp, energy=self.energy, effect=self.effect, seals=self.seals, note=self.note,
                    ghost=None if self.sleep else self.ghost, nextGhost=None if self.sleep else ghost,
                    sleep=self.sleep, threats=threats, moves=self.targets(), skills=self.targets(True),
                    won=self.won, ended=self.ended, score=self.score())

    def score(self):
        return self.gold + self.left * 3 + self.hp * 5 + (60 if len(self.seals) == 3 else 0)


def replay(board, run):
    game = Hunt(board, run.role)
    for action in run.path:
        game.move(action)
    return game


def has_escape(board, path, role):
    # 用真实规则试走候选路线，防止步数够、却必定在途中死亡的地图。
    game = Hunt(board, role)
    for n in path:
        if game.ended:
            break
        danger = n in game.forecast()[1] or (role == "guardian" and board.cells[n] == "trap")
        skill = role != "ranger" and danger and game.energy > 0 and not game.effect
        game.move(Action(to=n, skill=skill))
    return game.won


@lru_cache(maxsize=3)
def generate(day):
    rng = Random("dungeon:hunt:v1:" + day)
    # 将三印分布在不同方向，保证至少一条不消耗技能的双印通关路线。
    while True:
        cells = ["empty"] * 64
        cells[EXIT] = "door"
        cells[rng.choice([27, 28, 35, 36])] = "eye"
        seals = [rng.choice(area) for area in ([1, 9, 10, 16, 17], [21, 22, 29, 30, 37],
                                                [46, 47, 53, 54, 62])]
        rng.shuffle(seals)
        for pos, kind in zip(seals, SEALS):
            cells[pos] = kind
        available = [i for i in range(64) if cells[i] == "empty" and i not in (START, 48, 57, 6, 15)]
        rng.shuffle(available)
        for kind in ["wall"] * 8 + ["trap"] * 7 + ["gold"] * 7 + ["chest"] * 4:
            cells[available.pop()] = kind
        spawn = rng.choice([i for i in available if i < 40] or available)
        board = Board(day=day, cells=cells, spawn=spawn)
        routes = []
        for a, b, c in permutations(seals):
            legs = [route(cells, i, j) for i, j in ((START, a), (a, b), (b, EXIT), (b, c), (c, EXIT))]
            if None not in legs:
                first, second, end, third, last = legs
                routes.append((first + second + end, first + second + third + last))
        if not any(len(path) <= TURNS and has_escape(board, path, "ranger") for path, _ in routes):
            continue
        if any(len(triple) <= TURNS + 4 and has_escape(board, triple, role)
               for _, triple in routes for role in ("mage", "guardian")):
            return board
