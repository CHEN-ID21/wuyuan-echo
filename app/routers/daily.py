"""同一服务内共享每日地图与前十名，Redis 不可用时仍可挑战和上榜。"""
from hashlib import sha256

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from pydantic import BaseModel, ValidationError
from redis.exceptions import RedisError
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import daily, hunt
from app.database import get_db
from app.leaderboard_cache import get_client
from app.models import DailyBest, HuntBest

router = APIRouter(prefix="/api/daily", tags=["每日挑战"])
PREFIX = "dungeon:daily:v1"


class Entry(BaseModel):
    rank: int
    nickname: str
    score: int
    gold: int
    steps: int
    tag: str


class Standings(BaseModel):
    day: str
    entries: list[Entry]


def player_id(day, token):
    return sha256(f"{day}:{token}".encode()).hexdigest()


def cached(day, kind, model, ttl, load):
    key = f"{PREFIX}:{day}:{kind}"
    client = get_client()
    if client is not None:
        try:
            raw = client.get(key)
            if raw:
                value = model.model_validate_json(raw)
                if value.day == day:
                    return value
        except ValidationError:
            pass
        except RedisError:
            client = None
    value = load()
    if client is not None:
        try:
            client.set(key, value.model_dump_json(), ex=ttl)
        except RedisError:
            pass
    return value


@router.get("")
def challenge(response: Response) -> daily.Map:
    response.headers["Cache-Control"] = "no-store"
    day = daily.today()
    return cached(day, "map", daily.Map, 86400, lambda: daily.generate(day))


def entry(row, rank):
    return Entry(rank=rank, nickname=row.nickname, score=row.score, gold=row.gold,
                 steps=row.steps, tag=row.player_id[:16])


def top_ten(day, db, model=DailyBest):
    rows = db.scalars(select(model).where(model.day == day).order_by(
        model.score.desc(), model.player_id
    ).limit(10))
    entries = []
    for index, row in enumerate(rows, 1):
        rank = entries[-1].rank if entries and entries[-1].score == row.score else index
        entries.append(entry(row, rank))
    return Standings(day=day, entries=entries)


def personal_best(day, pid, db, model=DailyBest):
    row = db.get(model, (day, pid))
    if row is None:
        return None
    ahead = db.scalar(select(func.count()).select_from(model).where(
        model.day == day, model.score > row.score
    ))
    return entry(row, ahead + 1)


@router.get("/ranking")
def ranking(response: Response, db: Session = Depends(get_db),
            x_daily_token: str | None = Header(None, pattern=r"^[0-9a-f]{32}$"),
            pursuit: bool = False):
    response.headers["Cache-Control"] = "no-store"
    day = daily.today()
    model = HuntBest if pursuit else DailyBest
    kind = "hunt-ranking" if pursuit else "ranking"
    board = cached(day, kind, Standings, 15, lambda: top_ten(day, db, model))
    mine = None
    if x_daily_token:
        pid = player_id(day, x_daily_token)
        mine = next((item for item in board.entries if item.tag == pid[:16]), None)
        if mine is None and len(board.entries) == 10:
            mine = personal_best(day, pid, db, model)
    return {"day": day, "entries": board.entries, "mine": mine}


def store_best(db, day, pid, values, model=DailyBest):
    # 同一设备并发提交时，仅允许更高分覆盖原记录。
    improve = update(model).where(
        model.day == day, model.player_id == pid, model.score < values["score"]
    ).values(**values)
    if db.get(model, (day, pid)) is None:
        db.add(model(day=day, player_id=pid, **values))
        try:
            db.commit()
            return True
        except IntegrityError:
            db.rollback()
    changed = db.execute(improve).rowcount
    db.commit()
    return changed > 0


@router.post("/finish")
def finish(run: daily.Finish, db: Session = Depends(get_db)):
    day = daily.today()
    if day != run.day:
        raise HTTPException(409, "挑战已换日，请刷新今日地图。")
    try:
        # 结算始终从日期重建地图，不信任浏览器上报的分数或缓存内容。
        result = daily.replay(daily.generate(day), run.path)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return record(db, run, result, DailyBest)


def record(db, run, result, model):
    day = run.day
    pid = player_id(day, run.token)
    improved = store_best(db, day, pid, {**result, "nickname": run.nickname}, model)
    if improved:
        client = get_client()
        if client is not None:
            try:
                kind = "hunt-ranking" if model is HuntBest else "ranking"
                client.delete(f"{PREFIX}:{day}:{kind}")
            except RedisError:
                pass
    return {"score": result["score"], "improved": improved, "mine": personal_best(day, pid, db, model)}


@router.get("/hunt")
def hunt_map(response: Response) -> hunt.Board:
    response.headers["Cache-Control"] = "no-store"
    day = daily.today()
    return cached(day, "hunt-map", hunt.Board, 86400, lambda: hunt.generate(day))


def simulate(run):
    if run.day != daily.today():
        raise HTTPException(409, "挑战已换日，请刷新今日地图。")
    try:
        return hunt.replay(hunt.generate(run.day), run)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/hunt/play")
def hunt_play(run: hunt.Moves):
    return simulate(run).state()


@router.post("/hunt/finish")
def hunt_finish(run: hunt.Submission, db: Session = Depends(get_db)):
    game = simulate(run)
    if not game.won:
        raise HTTPException(422, "带着至少两枚印记抵达出口后才能上榜。")
    return record(db, run, {"score": game.score(), "steps": game.turn, "gold": game.gold}, HuntBest)
