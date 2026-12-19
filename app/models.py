# app/models.py
from sqlalchemy import Column, Integer, String, Boolean, JSON, DateTime, func
from app.database import Base

class DungeonMonster(Base):
    __tablename__ = "dungeon_monsters"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String(50), nullable=False)
    icon = Column(String(10), nullable=False)
    base_hp = Column(Integer, nullable=False)
    base_atk = Column(Integer, nullable=False)
    min_floor = Column(Integer, default=1)

class DungeonItem(Base):
    __tablename__ = "dungeon_items"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String(50), nullable=False)
    icon = Column(String(10), nullable=False)
    item_type = Column(String(20), nullable=False)
    value = Column(Integer, nullable=False)

class DungeonSession(Base):
    __tablename__ = "dungeon_sessions"
    session_id = Column(String(64), primary_key=True)
    player_name = Column(String(50), default="无名探险者")
    hp = Column(Integer, default=25)
    max_hp = Column(Integer, default=25)
    shield = Column(Integer, default=2)
    atk = Column(Integer, default=4)
    gold = Column(Integer, default=0)
    has_key = Column(Boolean, default=False)
    floor = Column(Integer, default=1)
    tiles_state = Column(JSON, nullable=False)
    is_game_over = Column(Boolean, default=False)
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now())

class DungeonLeaderboard(Base):
    __tablename__ = "dungeon_leaderboard"
    id = Column(Integer, primary_key=True, autoincrement=True)
    player_name = Column(String(50), nullable=False)
    floor_reached = Column(Integer, nullable=False)
    gold_earned = Column(Integer, nullable=False)
    created_at = Column(DateTime, default=func.now())


class PlayerProfile(Base):
    __tablename__ = "player_profiles"
    player_id = Column(String(32), primary_key=True)
    nickname = Column(String(12), nullable=False)
    save_data = Column(JSON, nullable=True)
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now())


class ChallengeScore:
    day = Column(String(10), primary_key=True)
    player_id = Column(String(64), primary_key=True)
    nickname = Column(String(12), nullable=False)
    score = Column(Integer, nullable=False)
    steps = Column(Integer, nullable=False)
    gold = Column(Integer, nullable=False)


class DailyBest(ChallengeScore, Base):
    __tablename__ = "daily_bests"


class HuntBest(ChallengeScore, Base):
    __tablename__ = "hunt_bests"
