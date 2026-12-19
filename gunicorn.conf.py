# Gunicorn auto-loads this file from the working directory.
#
# The question index downloads every question file from GitHub on a cold
# process.  That can take tens of seconds, which exceeds Gunicorn's default
# 30s worker timeout and makes the app answer 500/502 until the cache is
# warm.  Give slow requests room to finish; the code also prefetches the
# files concurrently to keep this window short.
timeout = 120
graceful_timeout = 30
