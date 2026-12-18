FROM node:22-bookworm-slim AS frontend-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY care/web ./care/web
COPY care/shared ./care/shared
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production CARE_HOST=0.0.0.0 PORT=4173
COPY --from=frontend-build /app/node_modules ./node_modules
COPY --from=frontend-build /app/dist ./dist
COPY care/server/demo-gateway.mjs ./care/server/demo-gateway.mjs
USER node
EXPOSE 4173
CMD ["node", "care/server/demo-gateway.mjs"]

FROM python:3.12-slim AS api
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 CARE_HOST=0.0.0.0 PORT=8000 CARE_DB=/data/care-demo.sqlite
COPY care/requirements-demo.txt ./care/requirements-demo.txt
COPY pyproject.toml ./
COPY voice_emotion ./voice_emotion
RUN pip install --no-cache-dir -r care/requirements-demo.txt . \
    && mkdir -p /data && chown 10001:10001 /data
COPY care/demo_api.py care/member_records.py care/google_voice.py care/mood.py care/interpret.py care/assessment.py care/triage.py care/voice_grade.py ./care/
COPY care_judge ./care_judge
COPY 동행AI_추천서비스.csv ./
COPY care/shared/care-demo.json care/shared/senior-call.json ./care/shared/
ENV KERAS_HOME=/tmp/keras NUMBA_CACHE_DIR=/tmp/numba
USER 10001:10001
EXPOSE 8000
CMD ["python", "-m", "care.demo_api"]
