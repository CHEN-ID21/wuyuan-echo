@echo off
wsl.exe -d Rocky9 -u redis --exec /usr/bin/redis-server --bind 127.0.0.1 --protected-mode yes --port 6379 --dir /var/lib/redis --dbfilename dungeon-cache.rdb --save "" --appendonly no --maxmemory 64mb --maxmemory-policy allkeys-lru
if errorlevel 1 pause
