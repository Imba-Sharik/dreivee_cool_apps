from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from .demo_intent import interpret
from .demo_ride import ORDERS, apply_command, initial_state
from .driver_tools import ACTIONS
from .llm_service import AssistantUnavailable
from .models import DemoRide


class DemoContext(serializers.Serializer):
    session = serializers.UUIDField()
    request_id = serializers.UUIDField()
    revision = serializers.IntegerField(min_value=0)


class HistoryMessage(serializers.Serializer):
    role = serializers.ChoiceField(choices=["user", "assistant"])
    content = serializers.CharField(max_length=2000)


class DemoMessage(serializers.Serializer):
    text = serializers.CharField()
    time = serializers.IntegerField()


class DemoDraft(serializers.Serializer):
    recipient = serializers.ChoiceField(choices=["passenger", "support"])
    text = serializers.CharField(allow_blank=True)


class DemoSnapshot(serializers.Serializer):
    revision = serializers.IntegerField()
    stage = serializers.ChoiceField(choices=["offer", "pickup", "waiting", "trip", "completed"])
    visible = serializers.ListField(child=serializers.CharField())
    order = serializers.CharField(allow_null=True)
    price = serializers.IntegerField()
    ratings = serializers.DictField(child=serializers.IntegerField())
    messages = DemoMessage(many=True)
    draft = DemoDraft(allow_null=True)


class DemoReply(serializers.Serializer):
    answer = serializers.CharField()
    state = DemoSnapshot()


class DemoCommandRequest(DemoContext):
    action = serializers.ChoiceField(choices=[*ACTIONS, "restore", "send_passenger", "resume"])
    order = serializers.ChoiceField(choices=list(ORDERS), required=False)
    value = serializers.IntegerField(required=False)
    text = serializers.CharField(max_length=500, required=False)


class DemoThrottle(AnonRateThrottle):
    scope = "demo_command"
    rate = "120/min"


def result(ride, answer, status="ok", speech=None):
    snapshot = DemoSnapshot({**ride.state, "revision": ride.revision}).data
    payload = {"answer": answer, "state": snapshot, "status": status}
    if speech:
        payload["tts_text"] = speech
    return payload


def run_demo(context, cmd=None, transcript=None, history=()):
    return next(demo_events(context, cmd, transcript, history, streaming=False))[1]


def demo_events(context, cmd=None, transcript=None, history=(), *, streaming=True):
    ride, _ = DemoRide.objects.get_or_create(pk=context["session"], defaults={"state": initial_state()})
    reply = ""
    speech = None
    if transcript and ride.revision == context["revision"] and ride.last_request != context["request_id"]:
        try:
            cmd, model_reply = yield from interpret(transcript, ride.state, history, streaming)
            if model_reply:
                reply, speech = model_reply["text"], model_reply["tts_text"]
        except AssistantUnavailable:
            yield "answer", result(ride, "Не разобрала фразу. Попробуй ещё раз.", "partial")
            return
    yield "answer", commit_demo(ride, context, cmd, reply, speech)


def commit_demo(ride, context, cmd, reply, speech):
    with transaction.atomic():
        ride = DemoRide.objects.select_for_update().get(pk=ride.pk)
        if ride.last_request == context["request_id"]:
            return result(ride, ride.last_reply, speech=ride.state.get("last_speech"))
        if cmd and cmd["action"] == "resume":
            ride.state.update(focus=None, pending=None, draft=None)
            reply = "Состояние поездки восстановлено."
        elif ride.revision != context["revision"]:
            return result(ride, "Состояние поездки изменилось. Повтори команду.")
        elif cmd:
            reply = apply_command(ride.state, cmd)
        ride.revision += 1
        ride.last_request = context["request_id"]
        ride.last_reply = reply
        ride.state["last_speech"] = speech
        ride.save()
        return result(ride, reply, speech=speech)


@extend_schema(operation_id="applyDemoCommand", request=DemoCommandRequest, responses={200: DemoReply})
@api_view(["POST"])
@throttle_classes([DemoThrottle])
def demo_command(request):
    serializer = DemoCommandRequest(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    return Response(run_demo(data, {key: data[key] for key in ("action", "order", "text", "value") if key in data}))
