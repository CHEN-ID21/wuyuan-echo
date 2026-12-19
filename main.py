# main.py
import html
from contextlib import asynccontextmanager
import sys
import os
import socket
import threading
import time
import urllib.request
import uvicorn
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from app.routers import daily, game
from app.database import init_db_data

# 获取资源根目录（兼容打包后的临时目录与本地开发）
def get_resource_path(relative_path):
    if hasattr(sys, '_MEIPASS'):
        return os.path.join(sys._MEIPASS, relative_path)
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), relative_path)


HOST = "127.0.0.1"
PORT = 18000
BASE_URL = f"http://{HOST}:{PORT}"


def port_in_use():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.2)
        return probe.connect_ex((HOST, PORT)) == 0


def wait_for_server(timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(BASE_URL + "/", timeout=0.5) as response:
                if response.status == 200:
                    return True
        except OSError:
            time.sleep(0.1)
    return False


def error_html(message):
    return f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <style>body{{margin:0;display:grid;place-items:center;height:100vh;background:#0b1119;color:#e6edf3;
    font:16px/1.7 system-ui,sans-serif}}section{{max-width:440px;padding:32px;border:1px solid #334155;
    border-radius:16px;background:#111827}}h1{{margin:0 0 12px;font-size:22px}}</style>
    <section><h1>游戏服务未能启动</h1><p>{html.escape(message)}</p>
    <p>请关闭占用端口的其他程序或稍后重试。</p></section></html>"""


def server_is_ours():
    """端口被占用时，确认是否已有本游戏实例在运行。"""
    try:
        with urllib.request.urlopen(BASE_URL + "/", timeout=0.5) as response:
            return response.status == 200 and "雾渊回响" in response.read().decode("utf-8", "ignore")
    except OSError:
        return False


def game_window(webview):
    return webview.create_window(
        title="雾渊回响",
        url=BASE_URL,
        width=1120,
        height=820,
        min_size=(390, 640),
        resizable=True,
        background_color="#0b1119"
    )


def error_window(webview, message):
    return webview.create_window(title="启动失败", html=error_html(message), resizable=False)

@asynccontextmanager
async def lifespan(application):
    # 启动时初始化表与默认数据，避免导入模块时产生副作用。
    init_db_data()
    yield


app = FastAPI(title="雾渊回响", lifespan=lifespan)
app.include_router(game.router)
app.include_router(daily.router)

static_dir = get_resource_path("static")
app.mount("/static", StaticFiles(directory=static_dir), name="static")

@app.get("/")
def index():
    return FileResponse(os.path.join(static_dir, "index.html"))

def start_server():
    """后台静默运行 FastAPI 服务"""
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning")

if __name__ == "__main__":
    import webview

    if port_in_use():
        # 已有本游戏实例时直接打开同一个服务，不再误报端口占用。
        window = game_window(webview) if server_is_ours() else error_window(webview, f"端口 {PORT} 已被占用。")
    else:
        server_thread = threading.Thread(target=start_server, daemon=True)
        server_thread.start()
        window = game_window(webview) if wait_for_server() else error_window(webview, "等待服务就绪超时。")
    webview.start(private_mode=False)
