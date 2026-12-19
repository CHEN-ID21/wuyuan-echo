import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi import HTTPException, Response
from pydantic import ValidationError
from redis.exceptions import ConnectionError, RedisError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import leaderboard_cache as cache
from app.database import Base
from app.models import DungeonLeaderboard, DungeonSession
from app.routers.game import (
    delete_save, finish_score, get_leaderboard, interact,
    read_profile, read_save, update_profile, write_save,
)
from app.schemas import ActionRequest, ProfileUpdate, SaveUpload, ScoreSubmission


class LeaderboardTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.db = Session(engine)
        self.addCleanup(self.db.close)
        key = patch.object(cache, "KEY", f"dungeon:test:{uuid4().hex}")
        key.start()
        self.addCleanup(key.stop)

    def query(self, status):
        response = Response()
        records = get_leaderboard(response, self.db)
        self.assertEqual(response.headers["X-Leaderboard-Cache"], status)
        return records

    def test_offline_or_disabled_preserves_top_five(self):
        self.db.add_all([
            DungeonLeaderboard(player_name="测试", floor_reached=1, gold_earned=n)
            for n in range(7)
        ])
        self.db.commit()
        offline = Mock()
        offline.get.side_effect = ConnectionError()
        read_only = Mock()
        read_only.get.return_value = None
        read_only.set.side_effect = ConnectionError()
        for client in (None, offline, read_only):
            with patch.object(cache, "get_client", return_value=client):
                self.assertEqual([r.gold_earned for r in self.query("BYPASS")], [6, 5, 4, 3, 2])

    def test_finish_score_populates_leaderboard_and_invalidates_cache(self):
        with patch.object(cache, "get_client", return_value=None):
            self.assertEqual(self.query("BYPASS"), [])
        submission = ScoreSubmission(player_name="旅人", floor=3, gold=42, won=False)
        with patch.object(cache, "invalidate") as invalidate:
            result = finish_score(submission, self.db)
        invalidate.assert_called_once_with()
        self.assertEqual((result.player_name, result.floor_reached, result.gold_earned), ("旅人", 3, 42))
        with patch.object(cache, "get_client", return_value=None):
            records = self.query("BYPASS")
        self.assertEqual([(r.player_name, r.floor_reached, r.gold_earned) for r in records],
                         [("旅人", 3, 42)])

    def test_finish_score_rejects_out_of_range(self):
        for payload in ({"player_name": "", "floor": 1, "gold": 0},
                        {"player_name": "旅人", "floor": 7, "gold": 0},
                        {"player_name": "旅人", "floor": 1, "gold": -1}):
            with self.assertRaises(ValueError):
                ScoreSubmission(**payload)

    def test_invalid_json_is_replaced(self):
        client = Mock()
        client.get.return_value = b"invalid"
        with patch.object(cache, "get_client", return_value=client):
            self.assertEqual(self.query("MISS"), [])
        client.set.assert_called_once_with(cache.KEY, b"[]", ex=cache.TTL_SECONDS)

    def test_redis_hit_and_invalidation_after_game_over(self):
        client = cache.get_client()
        try:
            if client is None or not client.ping():
                self.skipTest("Redis disabled")
        except RedisError:
            self.skipTest("Redis unavailable")
        self.addCleanup(client.delete, cache.KEY)
        self.assertEqual(self.query("MISS"), [])
        self.assertGreater(client.ttl(cache.KEY), 0)
        with patch.object(self.db, "query", side_effect=AssertionError("Unexpected SQL")):
            self.assertEqual(self.query("HIT"), [])

        tiles = [dict(id=i, revealed=False, type="empty", data=None) for i in range(64)]
        tiles[0].update(revealed=True, type="monster", data={"name": "测试", "hp": 10, "atk": 9})
        self.db.add(DungeonSession(session_id="test", player_name="测试玩家", hp=1,
                                   shield=0, tiles_state=tiles, floor=3, gold=42))
        self.db.commit()
        result = interact(ActionRequest(session_id="test", tile_id=0), self.db)
        self.assertTrue(result.is_game_over)
        self.assertFalse(client.exists(cache.KEY))
        records = self.query("MISS")
        self.assertEqual(records[0].gold_earned, 42)
        self.assertEqual(self.query("HIT"), records)


class ProfileTests(unittest.TestCase):
    PID = "0123456789abcdef0123456789abcdef"

    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.db = Session(engine)
        self.addCleanup(self.db.close)

    @staticmethod
    def payload(gold=5):
        return {
            "version": 3,
            "player": {"classId": "guardian", "gold": gold},
            "tiles": [{"id": i, "revealed": False, "type": "empty", "data": None} for i in range(64)],
            "isGameOver": False,
            "pending": None,
            "history": [],
            "savedAt": 1000,
        }

    def test_profile_default_and_nickname_update(self):
        profile = read_profile(self.PID, self.db)
        self.assertEqual(profile.nickname, "旅人cdef")
        self.assertFalse(profile.has_save)
        updated = update_profile(ProfileUpdate(player_id=self.PID, nickname="云端旅人"), self.db)
        self.assertEqual(updated.nickname, "云端旅人")
        self.assertEqual(read_profile(self.PID, self.db).nickname, "云端旅人")

    def test_save_round_trip_and_delete(self):
        saved = write_save(SaveUpload(player_id=self.PID, save=self.payload(42)), self.db)
        self.assertTrue(saved.has_save)
        self.assertEqual(saved.save["player"]["gold"], 42)
        self.assertEqual(read_save(self.PID, self.db).save["player"]["gold"], 42)
        empty = delete_save(self.PID, self.db)
        self.assertFalse(empty.has_save)
        self.assertIsNone(read_save(self.PID, self.db).save)

    def test_invalid_player_id_and_save(self):
        with self.assertRaises(ValidationError):
            ProfileUpdate(player_id="bad", nickname="旅人")
        with self.assertRaises(ValidationError):
            SaveUpload(player_id=self.PID, save={"version": 2})
