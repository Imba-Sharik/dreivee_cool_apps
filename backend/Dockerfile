FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 DJANGO_SETTINGS_MODULE=config.settings
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN useradd --create-home app && install -d -o app -g app /srv/uploads
COPY config ./config
COPY voice ./voice
COPY --from=shift_data *.json /frontend/app/shift/data/
COPY --from=drivee_reader feed_snapshots_reader.py /app/drivee_reader/feed_snapshots_reader.py
USER app
CMD ["sh", "-ec", "python -m django migrate --noinput && exec uvicorn config.asgi:application --host 0.0.0.0 --port 8000 --no-proxy-headers"]
