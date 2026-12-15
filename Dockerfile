FROM python:3.11-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HOME=/app/hf_cache

RUN pip install --no-cache-dir fastapi "uvicorn[standard]" pydantic && \
    pip install --no-cache-dir torch --extra-index-url https://pytorch.org && \
    pip install --no-cache-dir transformers peft accelerate safetensors sentencepiece huggingface_hub

COPY server.py /app/server.py

EXPOSE 8080
CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-8080}"]
