# app/routers/game.py
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response
from redis.exceptions import RedisError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app import leaderboard_cache
from app.database import get_db
from app.models import DungeonSession, DungeonLeaderboard, PlayerProfile
from app.schemas import (
    DungeonStateResponse, ActionRequest, PlayerState, ScoreSubmission, LeaderboardItem,
    ProfileUpdate, ProfileResponse, SaveUpload, SaveResponse, PLAYER_ID_PATTERN,
)
from app.engine import DungeonEngine

router = APIRouter(prefix="/api/game", tags=["Dungeon Game"])
PLAYER_ID_RE = re.compile(PLAYER_ID_PATTERN)


def get_profile(db: Session, player_id: str):
    if not PLAYER_ID_RE.fullmatch(player_id):
        raise HTTPException(422, "玩家标识无效")
    profile = db.get(PlayerProfile, player_id)
    if profile is not None:
        return profile
    profile = PlayerProfile(player_id=player_id, nickname="旅人" + player_id[-4:])
    db.add(profile)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        profile = db.get(PlayerProfile, player_id)
        if profile is None:
            raise HTTPException(500, "玩家档案创建失败")
    return profile


def profile_stamp(profile):
    return profile.updated_at.strftime("%m-%d %H:%M") if profile.updated_at else ""


@router.post("/start", response_model=DungeonStateResponse)
def start_game(db: Session = Depends(get_db)):
    session_id = str(uuid.uuid4())
    tiles_data = DungeonEngine.generate_floor_data(db, floor=1)

    session = DungeonSession(
        session_id=session_id,
        player_name="探险者·爱德华",
        hp=25,
        max_hp=25,
        shield=2,
        atk=4,
        gold=0,
        has_key=False,
        floor=1,
        tiles_state=tiles_data,
        is_game_over=False
    )
    db.add(session)
    db.commit()

    computed_tiles = DungeonEngine.compute_tiles_visibility(tiles_data)
    return DungeonStateResponse(
        session_id=session_id,
        player=PlayerState(
            hp=session.hp, max_hp=session.max_hp, shield=session.shield,
            atk=session.atk, gold=session.gold, has_key=session.has_key, floor=session.floor
        ),
        tiles=computed_tiles,
        log_msg="全新探索已存档至数据库！踏入地下 1 层...",
        is_game_over=False
    )


@router.post("/interact", response_model=DungeonStateResponse)
def interact(req: ActionRequest, db: Session = Depends(get_db)):
    session = db.query(DungeonSession).filter(DungeonSession.session_id == req.session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="会话不存在")
    if session.is_game_over:
        raise HTTPException(status_code=400, detail="本次探险已结束")

    # 直接使用 interact 返回的最新 tiles，坚决不走 ORM 缓存
    latest_tiles, log_msg = DungeonEngine.interact(db, session, req.tile_id)
    if session.is_game_over:
        leaderboard_cache.invalidate()
    computed_tiles = DungeonEngine.compute_tiles_visibility(latest_tiles)

    return DungeonStateResponse(
        session_id=session.session_id,
        player=PlayerState(
            hp=session.hp, max_hp=session.max_hp, shield=session.shield,
            atk=session.atk, gold=session.gold, has_key=session.has_key, floor=session.floor
        ),
        tiles=computed_tiles,
        log_msg=log_msg,
        is_game_over=session.is_game_over
    )


@router.post("/finish", response_model=LeaderboardItem)
def finish_score(run: ScoreSubmission, db: Session = Depends(get_db)):
    record = DungeonLeaderboard(
        player_name=run.player_name,
        floor_reached=run.floor,
        gold_earned=run.gold
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    leaderboard_cache.invalidate()
    return LeaderboardItem(
        player_name=record.player_name,
        floor_reached=record.floor_reached,
        gold_earned=record.gold_earned,
        created_at=record.created_at.strftime("%m-%d %H:%M")
    )


@router.get("/profile/{player_id}", response_model=ProfileResponse)
def read_profile(player_id: str, db: Session = Depends(get_db)):
    profile = get_profile(db, player_id)
    return ProfileResponse(
        player_id=profile.player_id,
        nickname=profile.nickname,
        has_save=profile.save_data is not None,
        updated_at=profile_stamp(profile),
    )


@router.put("/profile", response_model=ProfileResponse)
def update_profile(req: ProfileUpdate, db: Session = Depends(get_db)):
    profile = get_profile(db, req.player_id)
    profile.nickname = req.nickname
    db.commit()
    db.refresh(profile)
    return ProfileResponse(
        player_id=profile.player_id,
        nickname=profile.nickname,
        has_save=profile.save_data is not None,
        updated_at=profile_stamp(profile),
    )


@router.get("/save/{player_id}", response_model=SaveResponse)
def read_save(player_id: str, db: Session = Depends(get_db)):
    profile = get_profile(db, player_id)
    return SaveResponse(
        player_id=profile.player_id,
        has_save=profile.save_data is not None,
        updated_at=profile_stamp(profile),
        save=profile.save_data,
    )


@router.put("/save", response_model=SaveResponse)
def write_save(req: SaveUpload, db: Session = Depends(get_db)):
    profile = get_profile(db, req.player_id)
    profile.save_data = req.save
    db.commit()
    db.refresh(profile)
    return SaveResponse(
        player_id=profile.player_id,
        has_save=True,
        updated_at=profile_stamp(profile),
        save=profile.save_data,
    )


@router.delete("/save/{player_id}", response_model=SaveResponse)
def delete_save(player_id: str, db: Session = Depends(get_db)):
    profile = get_profile(db, player_id)
    profile.save_data = None
    db.commit()
    db.refresh(profile)
    return SaveResponse(
        player_id=profile.player_id,
        has_save=False,
        updated_at=profile_stamp(profile),
    )


@router.get("/leaderboard", response_model=list[LeaderboardItem])
def get_leaderboard(response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Leaderboard-Cache"] = "BYPASS"
    client = leaderboard_cache.get_client()
    if client is not None:
        try:
            cached = leaderboard_cache.read(client)
        except RedisError:
            client = None
        else:
            if cached is not None:
                response.headers["X-Leaderboard-Cache"] = "HIT"
                return cached

    records = db.query(DungeonLeaderboard).order_by(
        DungeonLeaderboard.floor_reached.desc(),
        DungeonLeaderboard.gold_earned.desc()
    ).limit(5).all()

    results = [
        LeaderboardItem(
            player_name=r.player_name,
            floor_reached=r.floor_reached,
            gold_earned=r.gold_earned,
            created_at=r.created_at.strftime("%m-%d %H:%M")
        ) for r in records
    ]
    if client is not None:
        try:
            leaderboard_cache.write(client, results)
        except RedisError:
            pass  # 写缓存失败不影响本次查询。
        else:
            response.headers["X-Leaderboard-Cache"] = "MISS"
    return results
