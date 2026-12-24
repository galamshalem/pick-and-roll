"""The bot's test result."""

import json

from fastapi import APIRouter, Request

from app.auth import CurrentUser
from app.errors import ApiError, documented
from app.schemas import BotReport

router = APIRouter(prefix="/bot", tags=["bot"])


@router.get("/report", responses=documented(401, 404))
def get_bot_report(_user: CurrentUser, request: Request) -> BotReport:
    path = request.app.state.settings.bot_report_path
    try:
        text = path.read_text()
    except FileNotFoundError:
        raise ApiError(404, "not_measured", "The bot hasn't been tested yet.") from None
    return BotReport.model_validate(json.loads(text)["report"])
