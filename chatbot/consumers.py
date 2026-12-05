import json
from channels.generic.websocket import AsyncWebsocketConsumer

from .ai_service import extract_document_text, generate_medical_reply_async

__all__ = ["ChatConsumer", "extract_document_text"]


class ChatConsumer(AsyncWebsocketConsumer):

    async def connect(self):
        await self.accept()

        await self.send(text_data=json.dumps({
            "message": "Hello! 👋 I'm your Disease Checker Bot.\n\nTell me your symptoms and I'll help you out."
        }))

    async def receive(self, text_data):
        data = json.loads(text_data)
        user_input = (data.get("message") or "").strip()
        attachments = data.get("attachments") or []
        provider = (data.get("provider") or "auto").strip()
        gemini_api_key = (data.get("geminiApiKey") or "").strip()
        reply = await generate_medical_reply_async(
            user_input,
            attachments,
            provider=provider,
            gemini_api_key=gemini_api_key,
        )
        await self.send(text_data=json.dumps({
            "message": reply
        }))
