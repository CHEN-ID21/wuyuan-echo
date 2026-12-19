# 雾渊回响

## 每日挑战与今日排行榜

启动 `main.py` 后，在选角页或冒险页点击「每日挑战」。浏览器也可以直接打开 [双影追猎](http://127.0.0.1:18000/static/daily.html) 或 [经典寻金](http://127.0.0.1:18000/static/daily.html?mode=classic)。两个模式共用昵称，各自保存当天进度与排名。挑战需要 FastAPI 服务，和之前导出的离线 HTML 版本相互独立。

### 双影追猎

- 初始 24 步、4 生命、2 次技能。点亮任意两座祭坛即可前往右上角出口。生命祭坛恢复 2 点生命，最高 5 点。沙漏增加 4 步，灵火增加 1 次技能。集齐三印另加 60 分。
- 追影朝你移动前所在的位置追击，守望者交替攻击十字和斜线。每格的红色数字是下一步落在该处会受到的总伤害。追影命中后休眠 3 步。
- 点击技能再选落点。游侠直线越过一格，守卫两步内免伤并把格挡转为金币，术士冻结双影四步。移动途中切换职业需要重走。
- 每一步通过 `POST /api/daily/hunt/play` 重放行动序列。提交成绩时 `POST /api/daily/hunt/finish` 再次核验。追猎日榜存入独立的 `hunt_bests` 表，使用单独的 Redis 缓存键和 `GET /api/daily/ranking?pursuit=true`。

### 经典寻金

- 北京时间每天零点更换 8×8 地图。使用方向键或点击相邻格移动，22 步内拿到钥匙并到达右上角出口。陷阱只扣一次生命，走回头路也会消耗步数。
- 成功逃离后按「金币 + 剩余步数 × 3 + 剩余生命 × 5」计分。输入 1 至 12 个汉字、字母、数字、下划线或短横线作为昵称，点击「提交成绩」参与当日排名。相同分数并列，重复挑战只更新更高分。
- 浏览器在本地保存当日路线和匿名标识，普通冒险与每日挑战共用昵称并把本局进度同步到服务端。换设备时需要保留相同的匿名标识才能恢复云端存档；清除浏览器数据后原存档将无法找回。连接同一后端的玩家共享榜单，独立安装的本地服务各自计分。
- `GET /api/daily` 读取地图，`POST /api/daily/finish` 按服务端日期重放路线并核算成绩，`GET /api/daily/ranking` 返回前十名和个人排名。数据库在启动时自动创建 `daily_bests` 表。Redis 按日期缓存地图和前十名，榜单缓存 15 秒，提高个人成绩后立即清除。Redis 断开时仍可提交和查榜。

## 普通冒险的职业专精

拾取首层钥匙后可以选择本局专精，也可稍后从「技能与补给」进入。守卫在反伤和治疗间选择，游侠可选择分裂攻击或击杀回能，术士可选择群体汲取或消耗生命强化伤害。已进入第二层及以后的旧存档也可补选。

## 云端存档与昵称

普通冒险与每日挑战共用一个 32 位匿名标识（浏览器 `daily_token`）和昵称。昵称通过 `GET/PUT /api/game/profile` 持久化；本局进度通过 `GET/PUT/DELETE /api/game/save/{player_id}` 保存在服务端 `player_profiles` 表，启动时自动建表。页面启动时会按存档自带的 `savedAt` 选择较新的本机或云端进度并互相同步；离线时仍可正常游玩，恢复联网后再次保存即会上传。匿名标识只保存在浏览器本地，清除浏览器数据或换设备时请备份 `daily_token`，否则无法关联原存档。

## Redis 排行榜缓存

在项目虚拟环境中安装 `requirements.txt` 后，按原方式运行 `main.py`。Redis 是可选服务，默认连接 `redis://127.0.0.1:6379/0`。启动游戏前可通过环境变量 `REDIS_URL` 指定其他实例，设置为空字符串可禁用缓存。数据库默认保存在项目目录，打包后的桌面版保存在用户数据目录；可用 `DUNGEON_DB_PATH` 指定其他位置。

以下两种启动方式任选一种，均使用本机 6379 端口。

- Windows 本机已在 WSL 的 Rocky9 中安装 Redis。重启电脑后双击 `start-redis.cmd`，保持该窗口开启即可。按 Ctrl+C 可停止服务。
- 使用 Docker 的环境可在项目目录运行 `docker compose up -d redis` 只启动缓存；运行 `docker compose up -d --build` 会同时启动游戏和缓存，数据库保存在 `dungeon-data` 卷中。停止全部服务用 `docker compose stop`。

展开「冒险记录与排行榜」时，页面请求 `GET /api/game/leaderboard`。本机成绩保留在浏览器内，只有通过后端游戏接口结算的成绩会进入服务端榜单。榜单为空或请求失败时，仅展示本机成绩。

服务端从数据库加载前五名，按楼层、金币降序排列。Redis 键为 `dungeon:leaderboard:v1:top5`，有效期 30 秒。对局结算提交后清除该键。Redis 不可用时仍可直接查数据库。不同游戏数据库应使用不同 Redis 库，避免共享同一榜单。

## 验证

游戏启动后，在 PowerShell 中连续执行两次以下命令，查看响应头 `X-Leaderboard-Cache`。首次填充缓存为 `MISS`，命中为 `HIT`，未启用或服务不可用时为 `BYPASS`。

```powershell
(Invoke-WebRequest http://127.0.0.1:18000/api/game/leaderboard).Headers['X-Leaderboard-Cache']
```

运行后端和前端测试。后端使用内存数据库和独立的测试键，Redis 不可用时会跳过真实连接测试。

```powershell
.\venv\Scripts\python.exe -m unittest discover -s tests -v
node --test tests/gameplay.test.cjs
```
