FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY seatrace seatrace
COPY demo demo
COPY tests tests
COPY web web
CMD ["python", "-m", "uvicorn", "seatrace.api:app", "--host", "0.0.0.0"]
