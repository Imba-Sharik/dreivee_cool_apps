from types import SimpleNamespace


def request_tools(client, *, model, instructions, messages, tools, max_tokens, bid_only):
    """Use native chat function calls and preserve observation IDs across harness steps."""
    conversation = [{"role": "system", "content": instructions}]
    for item in messages:
        if getattr(item, "type", None) == "function_call":
            conversation.append({"role": "assistant", "tool_calls": [{
                "id": item.call_id, "type": "function",
                "function": {"name": item.name, "arguments": item.arguments},
            }]})
        elif item.get("type") == "function_call_output":
            conversation.append({"role": "tool", "tool_call_id": item["call_id"], "content": item["output"]})
        else:
            conversation.append(item)

    options = {}
    if tools:
        options["tools"] = [{"type": "function", "function": {
            key: tool[key] for key in ("name", "description", "parameters")
        }} for tool in tools]
        if bid_only:
            options["tool_choice"] = {"type": "function", "function": {"name": "orders_bid"}}
    result = client.chat.completions.create(model=model, messages=conversation,
                                          max_tokens=max_tokens, temperature=0.1, **options)
    choice = result.choices[0]
    calls = [SimpleNamespace(type="function_call", call_id=call.id, name=call.function.name,
                             arguments=call.function.arguments) for call in choice.message.tool_calls or []]
    return SimpleNamespace(status="completed" if choice.finish_reason in {"stop", "tool_calls"} else "incomplete",
                           output=calls, output_text=choice.message.content or "", model=model)
