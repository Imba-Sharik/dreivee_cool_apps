import time
from uuid import uuid4

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from . import agenda, demand, earnings, replay, work_area
from .demo_intent import interpret, local_intent, normalize
from .demo_ride import apply_command, existing_bid_reply, initial_state, order_book
from .driver_tools import ACTIONS
from .llm_service import AssistantUnavailable
from .models import DemoRide
from .prepared_speech import select_clip
from .history import reply_for_driver
from .rag import service as rag_service


class DemoContext(serializers.Serializer):
    driver_position = serializers.ListField(child=serializers.FloatField(min_value=-180, max_value=180),
                                           min_length=2, max_length=2, required=False)
    session = serializers.UUIDField()
    request_id = serializers.UUIDField()
    revision = serializers.IntegerField(min_value=0)
    map_district = serializers.ChoiceField(choices=list(demand.DISTRICTS), required=False)
    map_event_id = serializers.ChoiceField(choices=demand.EVENT_IDS, allow_null=True, required=False)
    map_period = serializers.ChoiceField(choices=[0, 30], required=False)
    district_drive = serializers.BooleanField(required=False)
    enroute_order = serializers.RegexField(r"^(?:market|theatre|[0-9]+)$", max_length=24, required=False)
    driver_id = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=32767)


class HistoryMessage(serializers.Serializer):
    role = serializers.ChoiceField(choices=["user", "assistant"])
    content = serializers.CharField(max_length=2000)


class DemoMessage(serializers.Serializer):
    text = serializers.CharField()
    time = serializers.IntegerField()


class DemoDraft(serializers.Serializer):
    recipient = serializers.ChoiceField(choices=["passenger", "support"])
    text = serializers.CharField(allow_blank=True)


class SubmittedOffer(serializers.Serializer):
    order = serializers.CharField()
    price = serializers.IntegerField()


class EarningsMode(serializers.Serializer):
    work_area = serializers.CharField(required=False, allow_null=True)
    home_direction = serializers.CharField(required=False, allow_null=True)
    enabled = serializers.BooleanField()
    configuring = serializers.BooleanField()
    suggested_fare = serializers.IntegerField(allow_null=True, required=False)
    min_fare = serializers.IntegerField(allow_null=True)
    max_pickup = serializers.IntegerField(allow_null=True)
    offer = SubmittedOffer(allow_null=True)


class DemandSelection(serializers.Serializer):
    sequence = serializers.IntegerField()
    action = serializers.ChoiceField(choices=["demand_forecast", "demand_plan", "demand_events", "demand_show", "demand_depart", "demand_cancel_route"])
    event_id = serializers.ChoiceField(choices=demand.EVENT_IDS, required=False)
    district = serializers.CharField()
    period = serializers.IntegerField()
    weekday = serializers.IntegerField(min_value=0, max_value=6, required=False)
    hour = serializers.IntegerField(min_value=0, max_value=23, required=False)


class DemoSnapshot(serializers.Serializer):
    revision = serializers.IntegerField()
    stage = serializers.ChoiceField(choices=["offer", "pickup", "waiting", "trip", "completed"])
    visible = serializers.ListField(child=serializers.CharField())
    order = serializers.CharField(allow_null=True)
    price = serializers.IntegerField()
    ratings = serializers.DictField(child=serializers.IntegerField())
    messages = DemoMessage(many=True)
    draft = DemoDraft(allow_null=True)
    earnings = EarningsMode(default=earnings.initial_mode)
    demand = DemandSelection(required=False)
    orders = serializers.DictField(required=False)
    notification_ids = serializers.ListField(child=serializers.CharField(), required=False)
    replay = serializers.DictField(required=False)
    replay_ended = serializers.BooleanField(required=False)


class DemoLogDetails(serializers.Serializer):
    action = serializers.ChoiceField(choices=["announce", "recommend", "info"])
    order_id = serializers.CharField(required=False)
    bid = serializers.IntegerField(required=False)


class DemoReply(serializers.Serializer):
    answer = serializers.CharField()
    tts_text = serializers.CharField(required=False)
    audio_url = serializers.CharField(required=False)
    log_details = DemoLogDetails(required=False)
    state = DemoSnapshot()


class DemoCommandRequest(DemoContext):
    action = serializers.ChoiceField(choices=[*ACTIONS, "restore", "send_passenger", "resume", "earnings_step", "earnings_stop"])
    order = serializers.RegexField(r"^(?:market|theatre|[0-9]+)$", max_length=24, required=False)
    value = serializers.IntegerField(required=False)
    expected_fare = serializers.IntegerField(min_value=1, required=False)
    text = serializers.CharField(max_length=500, required=False)
    district = serializers.ChoiceField(choices=list(demand.DISTRICTS), required=False)
    period = serializers.ChoiceField(choices=[0, 30], required=False)
    weekday = serializers.IntegerField(min_value=0, max_value=6, required=False)
    hour = serializers.IntegerField(min_value=0, max_value=23, required=False)


class DemoThrottle(AnonRateThrottle):
    scope = "demo_command"
    rate = "120/min"


def result(ride, answer, status="ok", speech=None, audio_url=None, *, end_conversation=False, log_details=None):
    snapshot = DemoSnapshot({**ride.state, "revision": ride.revision}).data
    payload = {"answer": answer, "state": snapshot, "status": status}
    if speech:
        payload["tts_text"] = speech
    if audio_url:
        payload["audio_url"] = audio_url
    if end_conversation:
        payload["end_conversation"] = True
    if log_details:
        payload["log_details"] = log_details
    return payload


def run_demo(context, cmd=None, transcript=None, history=()):
    return next(demo_events(context, cmd, transcript, history, streaming=False))[1]


def demo_events(context, cmd=None, transcript=None, history=(), *, streaming=True):
    ride, _ = DemoRide.objects.get_or_create(pk=context["session"], defaults={"state": initial_state()})
    replay.refresh(ride.state)
    if transcript and agenda.matches_question(normalize(transcript)):
        answer = agenda.answer_question(transcript)
        yield "answer", result(ride, answer["text"], speech=answer["tts_text"])
        return
    reply = ""
    speech = None
    if transcript and earnings.STOP.fullmatch(normalize(transcript)):
        cmd = {"action": "earnings_stop"}
    elif transcript and ride.revision == context["revision"] and ride.last_request != context["request_id"]:
        historical = None
        if context.get("driver_id") is not None:
            historical = reply_for_driver(transcript, int(context["driver_id"]))
        if historical is not None:
            yield "answer", commit_demo(ride, context, None, historical["text"], None, transcript)
            return
        if rag_service.enabled() and rag_service.is_rag_question(transcript):
            rag_reply = rag_service.answer(rag_service.retrieve(transcript, session_id=context["session"]))
            if rag_reply is not None:
                yield "answer", result(ride, rag_reply["text"], speech=rag_reply.get("tts_text"))
                return
        try:
            turn_state = {**ride.state, "district_drive": context.get("district_drive", False),
                          "driver_position": context.get("driver_position", work_area.DRIVER_START),
                          "enroute_order": context.get("enroute_order")}
            cmd, model_reply = yield from interpret(transcript, turn_state, history, streaming, context["request_id"])
            if model_reply:
                reply, speech = model_reply["text"], model_reply["tts_text"]
        except AssistantUnavailable:
            yield "answer", result(ride, "Не разобрала фразу. Попробуй ещё раз.", "partial")
            return
    if (cmd and "replay" in ride.state and cmd["action"] in ("accept", "decline", "bid")
            and cmd.get("order") is None and cmd.get("expected_fare") is None
            and ride.state["stage"] == "offer" and ride.state.get("focus")):
        cmd = {**cmd, "order": ride.state["focus"]}
    yield "answer", commit_demo(ride, context, cmd, reply, speech, transcript)


def demo_log_details(ride, cmd, context):
    if not cmd:
        return None
    state = ride.state
    orders = order_book(state)
    action = cmd["action"]
    if action == "recommend" and state["stage"] == "offer" and state.get("focus"):
        order_id = state["focus"]
        bid = max(orders[order_id]["fare"], state["earnings"].get("min_fare") or 0)
        return {"action": "recommend", "order_id": order_id, "bid": bid}
    if action == "earnings_step":
        offer = state["earnings"].get("offer")
        if offer:
            return {"action": "announce", "order_id": offer["order"], "bid": offer["price"]}
        if state["stage"] == "pickup":
            return {"action": "info", "order_id": state["order"], "bid": state["price"]}
        return {"action": "info", **({"order_id": cmd["order"]} if cmd.get("order") else {})}
    order_id = cmd.get("order")
    if not order_id and action in ("bid", "accept", "decline"):
        order_id = context.get("enroute_order")
    if not order_id and action in ("bid", "accept", "decline", "arrive", "start", "finish", "meeting", "destination", "rate"):
        order_id = state.get("order") or state.get("focus")
    details = {"action": "info"}
    if order_id:
        details["order_id"] = order_id
    if action == "bid" and type(cmd.get("value")) is int:
        details["bid"] = cmd["value"]
    elif action == "accept" and order_id in orders:
        details["bid"] = orders[order_id]["fare"]
    return details


def commit_demo(ride, context, cmd, reply, speech, transcript=None):
    with transaction.atomic():
        ride = DemoRide.objects.select_for_update().get(pk=ride.pk)
        replay.refresh(ride.state)
        if ride.last_request == context["request_id"]:
            return result(ride, ride.last_reply, speech=ride.state.get("last_speech"),
                          audio_url=ride.state.get("last_audio_url"),
                          end_conversation=ride.state.get("last_end_conversation", False),
                          log_details=ride.state.get("last_log_details"))
        request_id = str(context["request_id"])
        receipts = ride.state.get("offer_receipts", [])
        for receipt in reversed(receipts):
            if receipt["request_id"] == request_id:
                return result(ride, receipt["answer"], speech=receipt["speech"], audio_url=receipt["audio_url"],
                              log_details=receipt.get("log_details"))
        end_conversation = bool(cmd and cmd["action"] == "conversation_end")
        if cmd and cmd["action"] == "resume":
            ride.state.pop("demand", None)
            ride.state.update(focus=None, pending=None, draft=None)
            ride.state.setdefault("earnings", earnings.initial_mode()).update(enabled=False, configuring=False, suggested_fare=None)
            reply = "Состояние поездки восстановлено."
        elif cmd and cmd["action"] == "earnings_stop":
            reply = apply_command(ride.state, cmd)
        elif ride.revision != context["revision"]:
            if cmd and cmd["action"] == "earnings_step":
                return result(ride, "")
            stale_cmd = cmd or (local_intent(transcript, ride.state) if transcript else None)
            previous_bid = stale_cmd and existing_bid_reply(ride.state, stale_cmd, context.get("enroute_order"))
            if previous_bid:
                speech, audio_url = select_clip(previous_bid, {})
                return result(ride, previous_bid, speech=speech, audio_url=audio_url,
                              log_details=demo_log_details(ride, stale_cmd, context))
            return result(ride, "Состояние поездки изменилось. Повтори команду.")
        elif end_conversation:
            reply = "Буду молчать."
        elif cmd and cmd["action"].startswith("demand_"):
            reply = demand.apply(ride.state, cmd, context)
        elif cmd:
            before = set(ride.state["visible"])
            reply = apply_command(ride.state, cmd, on_district_route=context.get("district_drive", False),
                                  enroute_order=context.get("enroute_order"),
                                  origin=context.get("driver_position", work_area.DRIVER_START))
            if "replay" in ride.state:
                removed = before.difference(ride.state["visible"])
                if cmd["action"] == "finish" and ride.state["stage"] == "completed":
                    removed.add(ride.state["order"])
                ride.state["replay_hidden"] = sorted(set(ride.state.get("replay_hidden", ())) | removed)
                ride.state["notification_ids"] = [
                    key for key in ride.state["notification_ids"] if key in ride.state["visible"]
                ]
            if ride.state["stage"] != "offer":
                ride.state.pop("demand", None)
        ride.revision += 1
        ride.last_request = context["request_id"]
        ride.last_reply = reply
        audio_url = None
        if cmd and reply and not speech and not end_conversation:
            speech, audio_url = select_clip(reply, ride.state)
        ride.state["last_speech"] = speech
        ride.state["last_audio_url"] = audio_url
        ride.state["last_end_conversation"] = end_conversation
        log_details = demo_log_details(ride, cmd, context) if reply else None
        ride.state["last_log_details"] = log_details
        if cmd and cmd["action"] in ("bid", "accept"):
            receipt = {"request_id": request_id, "answer": reply, "speech": speech, "audio_url": audio_url,
                       "log_details": log_details}
            ride.state["offer_receipts"] = [*receipts[-31:], receipt]
        ride.save()
        return result(ride, reply, speech=speech, audio_url=audio_url, end_conversation=end_conversation,
                      log_details=log_details)


@extend_schema(operation_id="applyDemoCommand", request=DemoCommandRequest, responses={200: DemoReply})
@api_view(["POST"])
@throttle_classes([DemoThrottle])
def demo_command(request):
    serializer = DemoCommandRequest(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    fields = ("action", "order", "text", "value", "expected_fare", "district", "period", "weekday", "hour")
    return Response(run_demo(data, {key: data[key] for key in fields if key in data}))


@extend_schema(exclude=True)
@api_view(["POST"])
@throttle_classes([DemoThrottle])
def start_replay(request):
    source = replay.configured_slice()
    if source is None:
        return Response({"detail": "Локальная смена не подключена."}, status=404)
    metadata = source[0]
    state = initial_state()
    state["replay"] = {"shift_id": metadata["shift_id"], "start": metadata["start"],
                       "end": metadata["end"], "started_at": time.time()}
    replay.refresh(state)
    ride = DemoRide.objects.create(pk=uuid4(), state=state)
    return Response({"session": str(ride.pk), **result(ride, "")}, status=201)


@extend_schema(exclude=True)
@api_view(["GET"])
def replay_snapshot(request, session):
    ride = DemoRide.objects.filter(pk=session, state__has_key="replay").first()
    if ride is None or replay.configured_slice() is None:
        return Response({"detail": "Смена не найдена."}, status=404)
    replay.refresh(ride.state)
    return Response(result(ride, ""), headers={"Cache-Control": "no-store"})
