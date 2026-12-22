FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY pyproject.toml ./
COPY radx_safety ./radx_safety
RUN pip install --no-cache-dir . && useradd --system --uid 10001 radx && mkdir -p /var/lib/radx-safety && chown radx /var/lib/radx-safety
USER radx
VOLUME /var/lib/radx-safety
# No EXPOSE on purpose: the gateway only makes outgoing connections.
ENTRYPOINT ["radx-safety"]
CMD ["run"]
