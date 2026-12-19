# app/database.py
import os
import sys
import time
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker


def _database_file():
    """返回稳定的数据库绝对路径，避免不同启动目录产生多份存档。"""
    configured = os.getenv("DUNGEON_DB_PATH")
    if configured:
        path = Path(configured).expanduser()
        if not path.is_absolute():
            path = Path(__file__).resolve().parent.parent / path
    elif getattr(sys, "frozen", False) or hasattr(sys, "_MEIPASS"):
        base = Path(os.environ.get("APPDATA") or (Path.home() / ".local" / "share"))
        path = base / "地牢迷雾探险" / "dungeon.db"
    else:
        path = Path(__file__).resolve().parent.parent / "dungeon.db"
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


# 使用本地 SQLite 数据库文件，无需安装 MySQL
SQLALCHEMY_DATABASE_URL = f"sqlite:///{_database_file().as_posix()}"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False}
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

def _seed():
    from app.models import DungeonItem, DungeonMonster
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        if db.query(DungeonMonster).count() == 0:
            monsters = [
                DungeonMonster(name="绿史莱姆", icon="🟢", base_hp=4, base_atk=2, min_floor=1),
                DungeonMonster(name="洞穴蝙蝠", icon="🦇", base_hp=5, base_atk=2, min_floor=1),
                DungeonMonster(name="哥布林斥候", icon="👾", base_hp=7, base_atk=3, min_floor=1),
                DungeonMonster(name="骷髅士兵", icon="💀", base_hp=10, base_atk=4, min_floor=2),
                DungeonMonster(name="石像鬼", icon="🗿", base_hp=14, base_atk=5, min_floor=3),
                DungeonMonster(name="深渊恶魔", icon="👹", base_hp=20, base_atk=7, min_floor=4),
            ]
            items = [
                DungeonItem(name="次级生命药水", icon="🧪", item_type="potion", value=8),
                DungeonItem(name="坚木圆盾", icon="🛡️", item_type="shield", value=4),
                DungeonItem(name="精钢短剑", icon="⚔️", item_type="sword", value=1),
                DungeonItem(name="散落的银币", icon="💰", item_type="gold", value=5),
                DungeonItem(name="沉重的金袋", icon="💰", item_type="gold", value=10),
            ]
            db.add_all(monsters + items)
            db.commit()
    finally:
        db.close()


def init_db_data():
    """首次启动自动初始化表与默认数据，多进程下用文件锁避免重复写入。"""
    lock_path = _database_file().with_suffix(".init.lock")
    deadline = time.monotonic() + 30
    while True:
        try:
            fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            break
        except FileExistsError:
            try:
                stale = time.time() - os.path.getmtime(lock_path) > 30
            except FileNotFoundError:
                continue
            if stale:
                try:
                    os.unlink(lock_path)
                    continue
                except OSError:
                    pass
            if time.monotonic() >= deadline:
                raise RuntimeError("数据库初始化等待超时")
            time.sleep(0.05)
    try:
        _seed()
    finally:
        os.close(fd)
        try:
            os.unlink(lock_path)
        except FileNotFoundError:
            pass