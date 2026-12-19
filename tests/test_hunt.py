import unittest
from itertools import permutations
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException, Response
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import hunt
from app.database import Base
from app.routers import daily as api


def test_board():
    cells = ["empty"] * 64
    cells[7], cells[27] = "door", "eye"
    cells[57:60] = ["spark", "sand", "life"]
    return hunt.Board(day="2026-12-13", cells=cells, spawn=16)


def walk(game, steps):
    for n in steps:
        game.move(hunt.Action(to=n))


class HuntTests(unittest.TestCase):
    def test_dash_skips_wall_and_spends_energy_only_once(self):
        board = test_board()
        board.cells[57] = "wall"
        g = hunt.Hunt(board, "ranger")
        with self.assertRaises(ValueError):
            walk(g, [58])
        self.assertEqual(g.energy, 2)
        g.move(hunt.Action(to=58, skill=True))
        self.assertEqual((g.energy, g.left, g.seals), (1, 27, ["sand"]))
        walk(g, [59, 58, 59])
        self.assertEqual((g.left, g.hp, g.seals), (24, 5, ["sand", "life"]))

    def test_danger_preview_and_shield(self):
        board = test_board()
        board.spawn = 40
        board.cells[48] = "trap"
        g = hunt.Hunt(board, "guardian")
        self.assertEqual(g.state()["threats"][48], 2)
        g.move(hunt.Action(to=48, skill=True))
        self.assertEqual((g.hp, g.gold, g.effect, g.sleep), (4, 30, 1, 3))
        self.assertFalse(g.targets(True))
        walk(g, [56, 48])
        self.assertEqual((g.hp, g.gold), (4, 30))

    def test_freeze_does_not_stop_traps(self):
        board = test_board()
        board.cells[48] = "trap"
        g = hunt.Hunt(board, "mage")
        g.move(hunt.Action(to=48, skill=True))
        self.assertEqual(g.forecast()[1], {})
        walk(g, [56, 48, 56])
        self.assertEqual((g.hp, g.ghost, g.effect), (3, board.spawn, 0))
        self.assertTrue(g.forecast()[1])

    def test_illegal_steps_locked_exit_and_defeat(self):
        g = hunt.Hunt(test_board(), "guardian")
        for n in (55, 0, 56):
            with self.assertRaises(ValueError):
                walk(g, [n])
        g.pos = 6
        self.assertNotIn(7, g.targets())
        g.energy = 0
        with self.assertRaises(ValueError):
            g.move(hunt.Action(to=5, skill=True))
        g.left = 1
        walk(g, [5])
        self.assertTrue(g.ended)
        self.assertFalse(g.targets())
        with self.assertRaises(ValidationError):
            hunt.Action(to=True)

    def test_generated_maps_offer_two_and_three_seal_routes(self):
        for day in range(1, 32):
            board = hunt.generate(f"2026-12-{day:02}")
            pairs, triples = False, False
            for a, b, c in permutations([board.cells.index(k) for k in hunt.SEALS]):
                legs = [hunt.route(board.cells, i, j) for i, j in
                        [(56, a), (a, b), (b, 7), (b, c), (c, 7)]]
                if None in legs:
                    continue
                x, y, z, u, v = legs
                pairs |= hunt.has_escape(board, x + y + z, "ranger")
                triples |= any(hunt.has_escape(board, x + y + u + v, r) for r in ("guardian", "mage"))
                if pairs and triples:
                    break
            self.assertTrue(pairs and triples)

    @patch.object(api, "get_client", return_value=None)
    @patch.object(api.daily, "today", return_value="2026-12-13")
    @patch.object(hunt, "generate", return_value=test_board())
    def test_verified_finish_and_separate_rankings(self, *_):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        moves = [57, 58, 59, 60, 61, 62, 63, 55, 47, 39, 31, 23, 15, 7]
        submission = hunt.Submission(day="2026-12-13", nickname="旅人", token=uuid4().hex,
                                     role="guardian", path=[hunt.Action(to=n) for n in moves])
        with Session(engine) as db:
            state = api.hunt_play(submission)
            self.assertTrue(state["won"])
            self.assertEqual(state["score"], 14 * 3 + 5 * state["hp"] + 60)
            result = api.hunt_finish(submission, db)
            self.assertEqual(state["score"], result["score"])
            self.assertFalse(api.hunt_finish(submission, db)["improved"])
            self.assertEqual(api.ranking(Response(), db, submission.token)["entries"], [])
            self.assertEqual(api.ranking(Response(), db, submission.token, True)["mine"].rank, 1)
            with self.assertRaises(HTTPException):
                api.hunt_finish(submission.model_copy(update={"path": submission.path[:-1]}), db)
            with self.assertRaises(HTTPException):
                api.hunt_finish(submission.model_copy(update={"path": submission.path + [hunt.Action(to=6)]}), db)
