# app/schemas.py
import json

from pydantic import BaseModel, Field, field_validator
from typing import List, Optional, Any

NICKNAME_PATTERN = r"^[\w\u4e00-\u9fff-]+$"
PLAYER_ID_PATTERN = r"^[0-9a-f]{32}$"

class TileData(BaseModel):
    id: int
    revealed: bool
    type: str
    data: Optional[dict] = None
    is_edge: bool = False
    is_blocked: bool = False

class PlayerState(BaseModel):
    hp: int
    max_hp: int
    shield: int
    atk: int
    gold: int
    has_key: bool
    floor: int

class DungeonStateResponse(BaseModel):
    session_id: str
    player: PlayerState
    tiles: List[TileData]
    log_msg: str
    is_game_over: bool

class ActionRequest(BaseModel):
    session_id: str
    tile_id: int

class ScoreSubmission(BaseModel):
    player_name: str = Field(min_length=1, max_length=12, pattern=NICKNAME_PATTERN)
    floor: int = Field(ge=1, le=6)
    gold: int = Field(ge=0, le=1_000_000)
    won: bool = False


class ProfileUpdate(BaseModel):
    player_id: str = Field(pattern=PLAYER_ID_PATTERN)
    nickname: str = Field(min_length=1, max_length=12, pattern=NICKNAME_PATTERN)


class SaveUpload(BaseModel):
    player_id: str = Field(pattern=PLAYER_ID_PATTERN)
    save: dict

    @field_validator("save")
    @classmethod
    def check_save(cls, value):
        if value.get("version") != 3:
            raise ValueError("存档版本不支持")
        if not isinstance(value.get("player"), dict):
            raise ValueError("存档角色数据无效")
        tiles = value.get("tiles")
        if not isinstance(tiles, list) or len(tiles) != 64:
            raise ValueError("存档地图数据无效")
        if len(json.dumps(value, ensure_ascii=False)) > 200_000:
            raise ValueError("存档内容过大")
        return value


class ProfileResponse(BaseModel):
    player_id: str
    nickname: str
    has_save: bool
    updated_at: str


class SaveResponse(BaseModel):
    player_id: str
    has_save: bool
    updated_at: str
    save: Optional[dict] = None


class LeaderboardItem(BaseModel):
    player_name: str
    floor_reached: int
    gold_earned: int
    created_at: str

    class Config:
        from_attributes = True