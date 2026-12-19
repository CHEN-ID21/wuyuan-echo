import unittest
from collections import deque
from datetime import date, timedelta
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException, Response
from pydantic import ValidationError
from redis.exceptions import RedisError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import daily
from app.database import Base
from app.models import DailyBest
from app.routers import daily as api


def safe_route(board):
    queue = deque([(board.start, [], False)])
    seen = set()
    while queue:
        pos, path, key = queue.popleft()
        if (pos, key) in seen:
            continue
        seen.add((pos, key))
        if pos == daily.EXIT:
            return path
        for n in [pos - 8, pos + 8, pos - 1, pos + 1]:
            if not 0 <= n < 64 or abs(n % 8 - pos % 8) > 1:
                continue
            cell = board.cells[n]
            if cell in ("wall", "trap") or (cell == "door" and not key):
                continue
            queue.append((n, path + [n], key or cell == "key"))
    raise AssertionError("无安全路线")


class MapTests(unittest.TestCase):
    def test_year_of_solvable_maps(self):
        layouts = set()
        for n in range(365):
            day = (date(2026, 1, 1) + timedelta(days=n)).isoformat()
            board = daily.generate(day)
            self.assertEqual(board, daily.generate(day))
            layouts.add(tuple(board.cells))
            self.assertEqual(board.cells.count("key"), 1)
            route = safe_route(board)
            self.assertEqual(len(route), 14)
            score = daily.replay(board, route)
            self.assertEqual(score["score"], score["gold"] + 39)
        self.assertEqual(len(layouts), 365)

    def test_rewards_and_traps_only_once_and_exit_on_last_step(self):
        cells = ["empty"] * 64
        cells[57:60] = ["trap", "chest", "key"]
        cells[7] = "door"
        board = daily.Map(day="2026-01-01", cells=cells)
        route = [57, 58] * 5 + [59, 60, 61, 62, 63, 55, 47, 39, 31, 23, 15, 7]
        self.assertEqual(daily.replay(board, route), {"steps": 22, "score": 35, "gold": 25})

    def test_rejects_bad_routes(self):
        cells = ["empty"] * 64
        cells[7] = "door"
        cells[48] = "wall"
        cells[57:61] = ["key", "trap", "trap", "trap"]
        board = daily.Map(day="2026-01-01", cells=cells)
        for path in ([55], [-1], [64], [48], [50], [57], [57, 58, 59, 60],
                     [57, 56] * 12, safe_route(board) + [15]):
            with self.assertRaises(ValueError):
                daily.replay(board, path)
        board.cells[48] = "empty"
        with self.assertRaisesRegex(ValueError, "未解锁"):
            daily.replay(board, [48, 40, 32, 24, 16, 8, 0, 1, 2, 3, 4, 5, 6, 7])
        with self.assertRaises(ValidationError):
            daily.Finish(day=board.day, token="a" * 32, nickname="旅人", path=[True])


class RankingTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.db = Session(engine)
        self.addCleanup(self.db.close)
        self.day = daily.today()
        self.path = safe_route(daily.generate(self.day))
        self.run = daily.Finish(day=self.day, token=uuid4().hex, nickname="旅人", path=self.path)

    @patch.object(api, "get_client", return_value=None)
    def test_personal_best_ties_rollover_and_no_redis(self, _):
        slower = self.run.model_copy(update={"path": [self.path[0], 56] + self.path})
        first = api.finish(slower, self.db)
        best = api.finish(self.run, self.db)
        self.assertEqual(first["score"] + 6, best["score"])
        self.assertFalse(api.finish(slower, self.db)["improved"])
        self.assertFalse(api.finish(self.run, self.db)["improved"])
        other = self.run.model_copy(update={"token": uuid4().hex})
        api.finish(other, self.db)
        top = api.ranking(Response(), self.db, self.run.token)
        self.assertEqual([row.rank for row in top["entries"]], [1, 1])
        self.assertEqual(top["mine"].score, best["score"])
        with patch.object(daily, "today", return_value="2070-01-01"):
            self.assertEqual(api.ranking(Response(), self.db, self.run.token)["entries"], [])
            with self.assertRaises(HTTPException) as ctx:
                api.finish(self.run, self.db)
            self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(len(self.db.scalars(select(DailyBest)).all()), 2)

    @patch.object(api, "get_client", return_value=None)
    def test_top_ten_and_personal_rank_outside_top_ten(self, _):
        mine = api.finish(self.run, self.db)
        for n in range(12):
            self.db.add(DailyBest(day=self.day, player_id=uuid4().hex, nickname="A",
                                  gold=100, steps=14, score=mine["score"] + n + 1))
        self.db.commit()
        result = api.ranking(Response(), self.db, self.run.token)
        self.assertEqual(len(result["entries"]), 10)
        self.assertEqual(result["mine"].rank, 13)

    def test_live_redis_isolated_keys(self):
        client = api.get_client()
        try:
            if client is None or not client.ping():
                self.skipTest("Redis disabled")
        except RedisError:
            self.skipTest("Redis unavailable")
        prefix = "dungeon:test:" + uuid4().hex
        map_key = f"{prefix}:{self.day}:map"
        rank_key = f"{prefix}:{self.day}:ranking"
        self.addCleanup(client.delete, map_key, rank_key)
        with patch.object(api, "PREFIX", prefix):
            api.challenge(Response())
            api.ranking(Response(), self.db, None)
            self.assertGreater(client.ttl(map_key), 0)
            self.assertGreater(client.ttl(rank_key), 0)
            with patch.object(api, "top_ten", side_effect=AssertionError("cache miss")):
                self.assertEqual(api.ranking(Response(), self.db, None)["entries"], [])
            api.finish(self.run, self.db)
            self.assertFalse(client.exists(rank_key))
            self.assertEqual(api.ranking(Response(), self.db, self.run.token)["mine"].rank, 1)
