#!/bin/bash
set -e

# Wakeword listener (voice recognition) is off by default; its dependencies are
# not installed in the image (see pyproject.toml). WAKEWORD_ENABLED=true to run it.
if [ "${WAKEWORD_ENABLED:-false}" = "false" ]; then
  echo "Wakeword listener disabled (WAKEWORD_ENABLED=false); starting sensor reader only"
  exec python main.py
fi

# Start sensor reader in background
python main.py &
SENSOR_PID=$!

# Start wakeword listener in background
python wakeword_listener.py &
WAKEWORD_PID=$!

echo "Started sensor reader (PID=$SENSOR_PID) and wakeword listener (PID=$WAKEWORD_PID)"

# Wait for either process to exit
wait -n $SENSOR_PID $WAKEWORD_PID
EXIT_CODE=$?

echo "A process exited with code $EXIT_CODE, shutting down..."
kill $SENSOR_PID $WAKEWORD_PID 2>/dev/null || true
wait
exit $EXIT_CODE
