import asyncio
import logging

from fastapi import WebSocket

logger = logging.getLogger(__name__)


class Hub:
    """Fans messages out to the WebSocket clients subscribed to a camera; one per API process until phase 10."""

    def __init__(self) -> None:
        self._subscriptions: dict[WebSocket, set[int]] = {}

    def register(self, socket: WebSocket, camera_ids: set[int]) -> None:
        self._subscriptions[socket] = set(camera_ids)

    def subscriptions(self, socket: WebSocket) -> set[int]:
        return set(self._subscriptions.get(socket, ()))

    def unregister(self, socket: WebSocket) -> None:
        self._subscriptions.pop(socket, None)

    async def publish(self, camera_id: int, message: dict) -> None:
        targets = [socket for socket, cameras in self._subscriptions.items() if camera_id in cameras]
        results = await asyncio.gather(*(socket.send_json(message) for socket in targets), return_exceptions=True)
        for socket, result in zip(targets, results):
            if isinstance(result, Exception):
                logger.info("dropping websocket subscriber after send failure: %s", type(result).__name__)
                self.unregister(socket)
