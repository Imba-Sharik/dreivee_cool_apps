from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from . import agenda, demand, earnings, work_area
from .demo_intent import interpret, local_intent, normalize
from .demo_ride import ORDERS, apply_command, existing_bid_reply, initial_state
from .driver_tools import ACTIONS
from .llm_service import AssistantUnavailable
from .models import DemoRide
from .prepared_speech import select_clip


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
    enroute_order = serializers.ChoiceField(choices=list(ORDERS), required=False)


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


class DemoReply(serializers.Serializer):
    answer = serializers.CharField()
    tts_text = serializers.CharField(required=False)
    audio_url = serializers.CharField(required=False)
    state = DemoSnapshot()


class DemoCommandRequest(DemoContext):
    action = serializers.ChoiceField(choices=[*ACTIONS, "restore", "send_passenger", "resume", "earnings_step", "earnings_stop"])
    order = serializers.ChoiceField(choices=list(ORDERS), required=False)
    value = serializers.IntegerField(required=False)
    text = serializers.CharField(max_length=500, required=False)
    district = serializers.ChoiceField(choices=list(demand.DISTRICTS), required=False)
    period = serializers.ChoiceField(choices=[0, 30], required=False)
    weekday = serializers.IntegerField(min_value=0, max_value=6, required=False)
    hour = serializers.IntegerField(min_value=0, max_value=23, required=False)


class DemoThrottle(AnonRateThrottle):
    scope = "demo_command"
    rate = "120/min"


def result(ride, answer, status="ok", speech=None, audio_url=None, *, end_conversation=False):
    snapshot = DemoSnapshot({**ride.state, "revision": ride.revision}).data
    payload = {"answer": answer, "state": snapshot, "status": status}
    if speech:
        payload["tts_text"] = speech
    if audio_url:
        payload["audio_url"] = audio_url
    if end_conversation:
        payload["end_conversation"] = True
    return payload


def run_demo(context, cmd=None, transcript=None, history=()):
    return next(demo_events(context, cmd, transcript, history, streaming=False))[1]


def demo_events(context, cmd=None, transcript=None, history=(), *, streaming=True):
    ride, _ = DemoRide.objects.get_or_create(pk=context["session"], defaults={"state": initial_state()})
    if transcript and agenda.matches_question(normalize(transcript)):
        answer = agenda.answer_question(transcript)
        yield "answer", result(ride, answer["text"], speech=answer["tts_text"])
        return
    reply = ""
    speech = None
    if transcript and earnings.STOP.fullmatch(normalize(transcript)):
        cmd = {"action": "earnings_stop"}
    elif transcript and ride.revision == context["revision"] and ride.last_request != context["request_id"]:
        try:
            turn_state = {**ride.state, "district_drive": context.get("district_drive", False),
                          "driver_position": context.get("driver_position", work_area.DRIVER_START),
                          "enroute_order": context.get("enroute_order")}
            cmd, model_reply = yield from interpret(transcript, turn_state, history, streaming, context["request_id"])
            if model_reply:
                reply, speech = model_reply["text"], model_reply["tts_text"]
        except AssistantUnavailable:
            yield "answer", result(
                ride, "Не разобрала фразу. Дай короткую команду, например «Найди выгодный заказ» или «Ставь 500».",
                "partial",
            )
            return
    yield "answer", commit_demo(ride, context, cmd, reply, speech, transcript)


def commit_demo(ride, context, cmd, reply, speech, transcript=None):
    with transaction.atomic():
        ride = DemoRide.objects.select_for_update().get(pk=ride.pk)
        if ride.last_request == context["request_id"]:
            return result(ride, ride.last_reply, speech=ride.state.get("last_speech"),
                          audio_url=ride.state.get("last_audio_url"),
                          end_conversation=ride.state.get("last_end_conversation", False))
        request_id = str(context["request_id"])
        receipts = ride.state.get("offer_receipts", [])
        for receipt in reversed(receipts):
            if receipt["request_id"] == request_id:
                return result(ride, receipt["answer"], speech=receipt["speech"], audio_url=receipt["audio_url"])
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
                return result(ride, previous_bid, speech=speech, audio_url=audio_url)
            return result(ride, "Состояние поездки изменилось. Повтори команду.")
        elif end_conversation:
            reply = "Буду молчать."
        elif cmd and cmd["action"].startswith("demand_"):
            reply = demand.apply(ride.state, cmd, context)
        elif cmd:
            reply = apply_command(ride.state, cmd, on_district_route=context.get("district_drive", False),
                                  enroute_order=context.get("enroute_order"),
                                  origin=context.get("driver_position", work_area.DRIVER_START))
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
        if cmd and cmd["action"] in ("bid", "accept"):
            receipt = {"request_id": request_id, "answer": reply, "speech": speech, "audio_url": audio_url}
            ride.state["offer_receipts"] = [*receipts[-31:], receipt]
        ride.save()
        return result(ride, reply, speech=speech, audio_url=audio_url, end_conversation=end_conversation)


@extend_schema(operation_id="applyDemoCommand", request=DemoCommandRequest, responses={200: DemoReply})
@api_view(["POST"])
@throttle_classes([DemoThrottle])
def demo_command(request):
    serializer = DemoCommandRequest(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    return Response(run_demo(data, {key: data[key] for key in ("action", "order", "text", "value", "district", "period", "weekday", "hour") if key in data}))
