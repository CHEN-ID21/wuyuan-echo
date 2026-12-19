"""服务端排行榜的短期缓存。数据库保存最终成绩。"""
import logging
import os
from functools import lru_cache

from pydantic import TypeAdapter, ValidationError
from redis import Redis
from redis.backoff import NoBackoff
from redis.exceptions import RedisError
from redis.retry import Retry

from app.schemas import LeaderboardItem

logger = logging.getLogger(__name__)
KEY = "dungeon:leaderboard:v1:top5"
TTL_SECONDS = 30
_entries = TypeAdapter(list[LeaderboardItem])


@lru_cache(maxsize=1)
def get_client() -> Redis | None:
    url = os.getenv("REDIS_URL", "redis://127.0.0.1:6379/0")
    if not url:
        return None
    try:
        return Redis.from_url(
            url,
            socket_connect_timeout=0.25,
            socket_timeout=0.25,
            retry=Retry(NoBackoff(), 0),
        )
    except (ValueError, TypeError):
        logger.warning("REDIS_URL 配置无效，排行榜将直接查询数据库")
        return None


def read(client: Redis) -> list[LeaderboardItem] | None:
    raw = client.get(KEY)
    if raw is None:
        return None
    try:
        records = _entries.validate_json(raw)
        return records if len(records) <= 5 else None
    except ValidationError:
        return None


def write(client: Redis, records: list[LeaderboardItem]) -> None:
    client.set(KEY, _entries.dump_json(records), ex=TTL_SECONDS)


def invalidate() -> None:
    client = get_client()
    if client is not None:
        try:
            client.delete(KEY)
        except RedisError:
            logger.warning("Redis 不可用，已提交的成绩仍保存在数据库中")
