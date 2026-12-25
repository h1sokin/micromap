# Архитектура

```mermaid
flowchart LR
  U[Браузер] -->|HTTP JSON| A[FastAPI]
  A -->|SQLite| DB[(Пользователи, проекты, версии)]
  A --> P[Безопасный парсер Compose]
  A --> I[Импорт Git API]
  I -->|GET, read-only| G[GitHub / GitLab]
  C[Локальный сборщик] -->|docker compose ps| D[Docker Engine]
  C -->|JSON, токен проекта| A
  U --> V[Canvas 2D / Three.js 3D]
```

Стрелка на карте направлена от зависимого сервиса к его зависимости. Если C зависит от B, а B от A, то при выборе A анализ проходит по обратным рёбрам и сообщает о B, C. При цикле множество посещённых вершин предотвращает бесконечный обход. Ручные связи маркируются отличие от задекларированных.

## API

| Метод | Endpoint | Назначение |
|---|---|---|
| GET | /api/health | Доступность API |
| POST | /api/auth/register, /api/auth/login, /api/auth/logout | Пользователь и сессия |
| GET | /api/auth/me | Текущий пользователь |
| GET | /api/projects | Проекты владельца |
| POST | /api/projects/compose, /api/projects/git, /api/projects/demo | Создание графа |
| GET | /api/projects/{id} | Карта и телеметрия |
| PUT | /api/projects/{id}/graph | Сохранение позиций и ручных связей |
| PUT | /api/projects/{id}/compose, /api/projects/{id}/git | Повторный импорт |
| GET | /api/projects/{id}/history | Сохранённые версии |
| GET | /api/projects/{id}/compare/{revision} | Сравнение |
| POST | /api/projects/{id}/impact | Анализ потенциального влияния |
| POST | /api/projects/{id}/collector-token | Выдача токена |
| POST | /api/collector/{id} | Приём живых статусов |
| DELETE | /api/projects/{id} | Удаление проекта владельцем |

Основные модули: `app/graph.py` (парсинг, анализ, сравнение), `app/security.py` (пароли/токены), `app/import_git.py` (Git API), `app/database.py` (SQLite), `app/main.py` (HTTP API), `frontend/src/graph.js` (визуализация), `frontend/src/main.js` (интерфейс и вызовы API), `tools/collect.py` (сборщик).
