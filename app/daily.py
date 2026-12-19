"""每日寻宝的地图与结算规则，独立于普通冒险。"""
from datetime import datetime, timedelta, timezone
from random import Random
from typing import Literal

from pydantic import BaseModel, Field, StrictInt

BEIJING = timezone(timedelta(hours=8))
SIZE = 8
START = 56
EXIT = 7
STEPS = 22
HP = 3
REWARDS = {"gold": 10, "chest": 25}


def today() -> str:
    return datetime.now(BEIJING).date().isoformat()


class Map(BaseModel):
    day: str
    cells: list[Literal["empty", "wall", "gold", "chest", "trap", "door", "key"]] = Field(
        min_length=64, max_length=64
    )
    start: int = START
    steps: int = STEPS
    hp: int = HP
    rewards: dict[str, int] = Field(default_factory=lambda: REWARDS.copy())


class Finish(BaseModel):
    day: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    token: str = Field(pattern=r"^[0-9a-f]{32}$")
    nickname: str = Field(pattern=r"^[\u4e00-\u9fffA-Za-z0-9_-]{1,12}$")
    path: list[StrictInt] = Field(min_length=1, max_length=STEPS)


def reachable_loot(cells, route):
    # 可从安全路线折返的格子。按原路返回时，已触发的陷阱不会再次扣血。
    cost = {cell: 0 for cell in route[:-1]}
    for _ in range((STEPS - len(route) + 1) // 2):
        for cell, damage in list(cost.items()):
            for other in (cell - SIZE, cell + SIZE, cell - 1, cell + 1):
                if not 0 <= other < SIZE ** 2 or abs(cell % SIZE - other % SIZE) > 1:
                    continue
                if cells[other] in ("wall", "door"):
                    continue
                risk = damage + int(cells[other] == "trap")
                if risk < cost.get(other, HP):
                    cost[other] = risk
    return cost.keys()


def generate(day: str) -> Map:
    rng = Random("dungeon:treasure:v1:" + day)
    # 保留一条经过钥匙的 14 步安全路线，剩下的步数可用于绕路寻宝。
    moves = [-SIZE] * 7 + [1] * 7
    rng.shuffle(moves)
    route = [START]
    for delta in moves:
        route.append(route[-1] + delta)
    cells = ["empty"] * (SIZE * SIZE)
    cells[EXIT] = "door"
    cells[rng.choice(route[4:11])] = "key"
    free = [i for i in range(64) if i not in route]
    rng.shuffle(free)
    for kind in ["wall"] * 9 + ["trap"] * 10:
        cells[free.pop()] = kind
    free = sorted(i for i in reachable_loot(cells, route) if cells[i] == "empty" and i != START)
    rng.shuffle(free)
    for slot, kind in zip(free, ["chest"] * 4 + ["gold"] * 10):
        cells[slot] = kind
    return Map(day=day, cells=cells)


def replay(board: Map, path: list[int]) -> dict[str, int]:
    position, hp, gold = START, HP, 0
    visited = set()
    key = False
    for step, target in enumerate(path, 1):
        row, col = divmod(position, SIZE)
        y, x = divmod(target, SIZE)
        if not 0 <= target < 64 or abs(y - row) + abs(x - col) != 1:
            raise ValueError("每步只能上下左右移动一格。")
        kind = board.cells[target]
        if kind == "wall" or (kind == "door" and not key):
            raise ValueError("路线经过石墙或未解锁的出口。")
        if target not in visited:
            visited.add(target)
            gold += REWARDS.get(kind, 0)
            if kind == "key":
                key = True
            if kind == "trap":
                hp -= 1
        if hp <= 0 or step > STEPS:
            raise ValueError("生命或步数已耗尽。")
        if kind == "door":
            if step != len(path):
                raise ValueError("离开后不能继续移动。")
            score = gold + (STEPS - step) * 3 + hp * 5
            return {"score": score, "steps": step, "gold": gold}
        position = target
    raise ValueError("抵达出口后才能提交成绩。")
