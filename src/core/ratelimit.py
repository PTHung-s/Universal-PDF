from collections import defaultdict, deque
from threading import Lock
from time import monotonic


class SlidingWindowLimiter:
    def __init__(self):
        self._requests = defaultdict(deque)
        self._lock = Lock()

    def allow(self, key, limit: int, window: float) -> bool:
        with self._lock:
            now = monotonic()
            stamps = self._requests[key]
            while stamps and stamps[0] <= now - window:
                stamps.popleft()
            if len(stamps) >= limit:
                return False
            stamps.append(now)
            return True


limiter = SlidingWindowLimiter()
