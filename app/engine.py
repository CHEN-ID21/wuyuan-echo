# app/engine.py
import random
import copy
import json
from typing import Dict, Any, List, Tuple
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified
from app.models import DungeonMonster, DungeonItem, DungeonSession, DungeonLeaderboard

GRID_SIZE = 8

class DungeonEngine:
    @classmethod
    def get_neighbors(cls, tile_id: int) -> List[int]:
        r = tile_id // GRID_SIZE
        c = tile_id % GRID_SIZE
        res = []
        if r > 0: res.append((r - 1) * GRID_SIZE + c)
        if r < GRID_SIZE - 1: res.append((r + 1) * GRID_SIZE + c)
        if c > 0: res.append(r * GRID_SIZE + (c - 1))
        if c < GRID_SIZE - 1: res.append(r * GRID_SIZE + (c + 1))
        return res

    @classmethod
    def parse_tiles(cls, raw_state: Any) -> List[Dict[str, Any]]:
        """关键兼容防坑：不管数据库返回的是字符串还是列表，都安全转为 Python 列表"""
        if isinstance(raw_state, str):
            try:
                return json.loads(raw_state)
            except Exception:
                return []
        return copy.deepcopy(raw_state)

    @classmethod
    def generate_floor_data(cls, db: Session, floor: int) -> List[Dict[str, Any]]:
        monsters_from_db = db.query(DungeonMonster).filter(DungeonMonster.min_floor <= floor).all()
        items_from_db = db.query(DungeonItem).all()

        tiles = [{"id": i, "revealed": False, "type": "empty", "data": None} for i in range(GRID_SIZE ** 2)]
        positions = list(range(GRID_SIZE ** 2))
        random.shuffle(positions)
        tiles[positions.pop()]["revealed"] = True
        idx = 0

        # 1. 钥匙与大门
        tiles[positions[idx]]["type"] = "key"; idx += 1
        tiles[positions[idx]]["type"] = "door"; idx += 1

        # 2. 怪物
        item_counts = {"potion": 3, "shield": 2, "sword": 2, "gold": 5}
        monster_count = min(8 + floor * 2, len(positions) - idx - sum(item_counts.values()))
        for _ in range(monster_count):
            pos = positions[idx]; idx += 1
            m_conf = random.choice(monsters_from_db)
            tiles[pos]["type"] = "monster"
            tiles[pos]["data"] = {
                "name": m_conf.name,
                "icon": m_conf.icon,
                "hp": m_conf.base_hp + (floor - 1) * 2,
                "max_hp": m_conf.base_hp + (floor - 1) * 2,
                "atk": m_conf.base_atk + (floor - 1)
            }

        for item_type, count in item_counts.items():
            candidates = [item for item in items_from_db if item.item_type == item_type]
            for _ in range(count):
                item = random.choice(candidates)
                tiles[positions[idx]]["type"] = item_type
                tiles[positions[idx]]["data"] = {"name": item.name, "value": item.value}
                idx += 1

        return tiles

    @classmethod
    def compute_tiles_visibility(cls, tiles: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        alive_monsters = [t for t in tiles if t.get("revealed") and t.get("type") == "monster"]
        monster_neighbors = set()
        for m in alive_monsters:
            monster_neighbors.update(cls.get_neighbors(m["id"]))

        revealed_ids = {t["id"] for t in tiles if t.get("revealed")}
        result = []
        for t in tiles:
            t_copy = dict(t)
            neighbors = cls.get_neighbors(t["id"])
            is_edge = any(n in revealed_ids for n in neighbors)
            t_copy["is_edge"] = is_edge
            t_copy["is_blocked"] = (t["id"] in monster_neighbors) and is_edge
            result.append(t_copy)
        return result

    @classmethod
    def interact(cls, db: Session, session: DungeonSession, tile_id: int) -> Tuple[List[Dict[str, Any]], str]:
        # 兼容性安全读取
        tiles = cls.parse_tiles(session.tiles_state)
        if not 0 <= tile_id < len(tiles):
            return tiles, "无效的石砖编号。"
        target = tiles[tile_id]
        log_msg = ""

        # 1. 翻开迷雾
        if not target.get("revealed"):
            revealed_neighbors = [
                tiles[index] for index in cls.get_neighbors(tile_id) if tiles[index]["revealed"]
            ]
            if any(tile["type"] == "monster" for tile in revealed_neighbors):
                return tiles, "旁边有怪兽封锁，必须先击败它。"
            if not revealed_neighbors:
                return tiles, "只能翻开与已探索区域相邻的石砖。"
            target["revealed"] = True
            if target["type"] == "monster":
                log_msg = f"遭遇 {target['data']['name']}！周围通道被封锁！"
            elif target["type"] == "key":
                log_msg = "迷雾散开，发现了一柄 🗝️ 钥匙！"
            elif target["type"] == "door":
                log_msg = "迷雾散开，发现了一座通往深处的 🚪 石门！"
            elif target["type"] in ["potion", "shield", "sword", "gold"]:
                log_msg = "迷雾散开，发现了散落的战利品！"
            else:
                log_msg = "翻开古老石砖，四周迷雾扩散消退。"

        # 2. 攻击怪物
        elif target["type"] == "monster":
            m = target["data"]
            m["hp"] -= session.atk
            if m["hp"] <= 0:
                reward = 3 + session.floor
                session.gold += reward
                log_msg = f"击杀了 {m['name']}！获得 {reward} 金币！"
                target["type"] = "empty"
                target["data"] = None
            else:
                absorbed = min(session.shield, m["atk"])
                damage = min(session.hp, m["atk"] - absorbed)
                session.shield -= absorbed
                session.hp -= damage
                log_msg = f"对 {m['name']} 造成 {session.atk} 伤害！护盾吸收 {absorbed} 点，生命减少 {damage} 点！"

                if session.hp <= 0:
                    session.hp = 0
                    session.is_game_over = True
                    log_msg = "你倒在了地牢深处..."
                    record = DungeonLeaderboard(
                        player_name=session.player_name,
                        floor_reached=session.floor,
                        gold_earned=session.gold
                    )
                    db.add(record)

        # 3. 拾取与开门
        else:
            t_type = target["type"]
            val = target["data"].get("value", 0) if target.get("data") else 0
            if t_type == "potion":
                healed = min(val, session.max_hp - session.hp)
                session.hp += healed
                log_msg = f"饮用药水，生命恢复 {healed} 点！"
            elif t_type == "shield":
                session.shield += val
                log_msg = f"穿戴护盾，增加 {val} 点临时护盾！"
            elif t_type == "sword":
                session.atk += val
                log_msg = f"换装利刃，攻击力永久提升 {val} 点！"
            elif t_type == "gold":
                session.gold += val
                log_msg = f"捡起钱币，获得 {val} 金币！"
            elif t_type == "key":
                session.has_key = True
                log_msg = "拿到本层钥匙！速速寻门前往下一层！"
            elif t_type == "door":
                if not session.has_key:
                    return tiles, "大门被封印，必须先找到本层的 🗝️ 钥匙！"
                else:
                    session.floor += 1
                    session.hp = min(session.max_hp, session.hp + 5)
                    session.has_key = False
                    tiles = cls.generate_floor_data(db, session.floor)
                    session.tiles_state = tiles
                    flag_modified(session, "tiles_state")
                    db.commit()
                    return tiles, f"踏入传送门，进入地下第 {session.floor} 层！"

            target["type"] = "empty"
            target["data"] = None

        session.tiles_state = tiles
        flag_modified(session, "tiles_state")
        db.commit()
        return tiles, log_msg