FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir 'fastapi>=0.115,<1' 'uvicorn>=0.32,<1' 'redis>=5,<8' 'psycopg[binary]>=3.2,<4'
COPY service.py .
USER 10001:10001
CMD ["uvicorn", "service:app", "--host", "0.0.0.0", "--port", "8000"]
