import asyncio
import heapq
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from model_router.config import PRIORITY_RANKS


@dataclass(order=True)
class _Waiter:
    priority_rank: int
    arrival_ts: float
    seq: int
    future: asyncio.Future[str] = field(compare=False)
    allowed_keys: List[str] = field(compare=False)
    cancelled: bool = field(default=False, compare=False)


class EndpointSlotState:
    def __init__(self, key: str, box: str, endpoint: str, slots_total: int) -> None:
        self.key = key
        self.box = box
        self.endpoint = endpoint
        self.slots_total = max(1, int(slots_total))
        self.in_flight = 0
        self.peak_in_flight = 0
        self.remote_busy = 0
        self.total_served = 0
        self.total_errors = 0

    @property
    def effective_free_slots(self) -> int:
        # Enforce local in_flight strictly against slots_total; also respect remote_busy when idle locally
        used = (
            max(self.in_flight, min(self.remote_busy, self.slots_total))
            if self.in_flight == 0
            else self.in_flight
        )
        return max(0, self.slots_total - used)

    def can_acquire_now(self) -> bool:
        return self.in_flight < self.slots_total


class PrioritySlotScheduler:
    """
    Per-endpoint concurrency enforcement + priority queue (interactive > family > agent > batch).
    Guarantees that in_flight requests on any endpoint NEVER exceed slots_total.
    """

    def __init__(self) -> None:
        self._endpoints: Dict[str, EndpointSlotState] = {}
        self._waiters: List[_Waiter] = []
        self._seq = 0
        self._lock = asyncio.Lock()

    def ensure_endpoint(
        self, key: str, box: str, endpoint: str, slots_total: int
    ) -> EndpointSlotState:
        state = self._endpoints.get(key)
        if state is None:
            state = EndpointSlotState(
                key=key, box=box, endpoint=endpoint, slots_total=slots_total
            )
            self._endpoints[key] = state
        else:
            state.slots_total = max(1, int(slots_total))
        return state

    def update_remote_slots(
        self, key: str, box: str, endpoint: str, slots_total: int, slots_busy: int
    ) -> None:
        state = self.ensure_endpoint(key, box, endpoint, slots_total)
        state.remote_busy = max(0, int(slots_busy))

    def get_state(self, key: str) -> Optional[EndpointSlotState]:
        return self._endpoints.get(key)

    async def acquire(
        self,
        candidate_keys: List[str],
        priority: str,
        max_wait_s: float,
    ) -> Tuple[str, float]:
        t0 = time.monotonic()
        p_rank = PRIORITY_RANKS.get(priority.lower(), 0)

        async with self._lock:
            for key in candidate_keys:
                st = self._endpoints.get(key)
                if st is not None and st.can_acquire_now():
                    st.in_flight += 1
                    st.peak_in_flight = max(st.peak_in_flight, st.in_flight)
                    return key, 0.0

            loop = asyncio.get_running_loop()
            fut: asyncio.Future[str] = loop.create_future()
            self._seq += 1
            waiter = _Waiter(
                priority_rank=p_rank,
                arrival_ts=t0,
                seq=self._seq,
                future=fut,
                allowed_keys=list(candidate_keys),
            )
            heapq.heappush(self._waiters, waiter)

        try:
            chosen_key = await asyncio.wait_for(fut, timeout=max_wait_s)
            queued_ms = round((time.monotonic() - t0) * 1000.0, 2)
            return chosen_key, queued_ms
        except asyncio.TimeoutError:
            async with self._lock:
                waiter.cancelled = True
                if fut.done() and not fut.cancelled():
                    granted_key = fut.result()
                    await self._release_locked(granted_key)
            raise TimeoutError(
                f"Queue timeout after {max_wait_s:.1f}s waiting for slots on {candidate_keys} (priority={priority})"
            )

    async def release(self, key: str, had_error: bool = False) -> None:
        async with self._lock:
            await self._release_locked(key, had_error=had_error)

    async def _release_locked(self, key: str, had_error: bool = False) -> None:
        st = self._endpoints.get(key)
        if st is None:
            return
        st.total_served += 1
        st.total_errors += had_error

        valid_waiters = [
            w for w in self._waiters if not w.cancelled and not w.future.done()
        ]
        valid_waiters.sort()

        for w in valid_waiters:
            if key in w.allowed_keys:
                w.cancelled = True
                w.future.set_result(key)
                break
        else:
            st.in_flight = max(0, st.in_flight - 1)

        self._waiters = [
            w for w in self._waiters if not w.cancelled and not w.future.done()
        ]
        heapq.heapify(self._waiters)

    def snapshot(self) -> Dict[str, Any]:
        active_waiters = [
            w for w in self._waiters if not w.cancelled and not w.future.done()
        ]
        by_priority = {p: 0 for p in PRIORITY_RANKS}
        inv_rank = {v: k for k, v in PRIORITY_RANKS.items()}

        for w in active_waiters:
            pname = inv_rank.get(w.priority_rank, "interactive")
            by_priority[pname] += 1

        endpoints_snap = {
            k: {
                "box": st.box,
                "endpoint": st.endpoint,
                "slots_total": st.slots_total,
                "in_flight": st.in_flight,
                "peak_in_flight": st.peak_in_flight,
                "remote_busy": st.remote_busy,
                "free_slots": st.effective_free_slots,
                "total_served": st.total_served,
                "total_errors": st.total_errors,
            }
            for k, st in self._endpoints.items()
        }

        return {
            "queued_total": len(active_waiters),
            "queued_by_priority": by_priority,
            "endpoints": endpoints_snap,
        }
