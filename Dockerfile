FROM python:3.13-slim

WORKDIR /app

# 先装依赖，利用 Docker 层缓存
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 再拷贝源码（venv / black_reef_engine 等已在 .dockerignore 排除）
COPY . .

EXPOSE 8000

# CloudBase 云托管会通过 PORT 环境变量告知监听端口（默认 8000）
CMD ["sh", "-c", "gunicorn main:app --bind 0.0.0.0:${PORT:-8000} --workers 2 --worker-class uvicorn.workers.UvicornWorker --timeout 120"]
