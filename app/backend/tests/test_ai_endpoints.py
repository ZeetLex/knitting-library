"""Provider contracts use synthetic responses, never real models or credentials."""
import json
import unittest
from unittest.mock import patch

import httpx

from app.ai import endpoints as ep

SCHEMA = {"type": "object", "properties": {"ok": {"const": True}}, "required": ["ok"], "additionalProperties": False}


class EndpointTests(unittest.TestCase):
    def run_request(self, kind="generic", callback=None, **settings):
        config = ep.resolve("guide", {"ai_model": "test", "ai_base_url": "http://local.test/v1", "ai_endpoint_type": kind})
        config.update(settings)
        seen = []
        def handler(request):
            if request.url.path.endswith("/models"):
                return httpx.Response(200, json={"data": [{"id": "test"}], "models": [{"type": "llm", "key": "test", "capabilities": {"vision": False, "reasoning": {"allowed_options": ["off", "on"]}}}]})
            if request.url.path == "/api/tags":
                return httpx.Response(200, json={"models": [{"name": "test"}]})
            if request.url.path == "/api/show":
                return httpx.Response(200, json={"capabilities": [], "thinking": {"values": [True, False]}})
            if request.url.path == "/api/ps":
                return httpx.Response(200, json={"models": []})
            body = json.loads(request.content)
            seen.append((request, body))
            if callback:
                return callback(request, body, len(seen))
            if kind == "ollama":
                return httpx.Response(200, json={"message": {"content": '{"ok":true}'}, "done_reason": "stop", "eval_count": 5})
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"ok":true}'}, "finish_reason": "stop"}], "usage": {"completion_tokens": 5}})
        real_client = httpx.Client
        with patch.object(ep.httpx, "Client", side_effect=lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw)):
            result = ep.Endpoint(config).ask("Return JSON", [{"type": "text", "text": "A synthetic test"}], SCHEMA)
        return result, seen

    def test_keyless_compatible_schema_without_router_options(self):
        result, seen = self.run_request()
        request, body = seen[-1]
        self.assertNotIn("authorization", request.headers)
        self.assertNotIn("provider", body)
        self.assertNotIn("reasoning", body)
        self.assertEqual(body["response_format"]["type"], "json_schema")
        self.assertEqual(ep.parse_json(result.text, SCHEMA), {"ok": True})

    def test_ollama_native_schema_thinking_and_context(self):
        result, seen = self.run_request("ollama", reasoning="off", context_tokens=16384)
        request, body = seen[-1]
        self.assertEqual(request.url.path, "/api/chat")
        self.assertFalse(body["think"])
        self.assertEqual(body["format"], SCHEMA)
        self.assertEqual(body["options"]["num_ctx"], 16384)
        self.assertNotIn("provider", body)

    def test_lmstudio_schema_uses_compatible_chat(self):
        _, seen = self.run_request("lmstudio")
        self.assertEqual(seen[-1][0].url.path, "/v1/chat/completions")

    def test_lmstudio_explicit_thinking_uses_native_validated_output(self):
        def response(request, body, count):
            self.assertEqual(request.url.path, '/api/v1/chat')
            self.assertEqual(body['reasoning'], 'off')
            self.assertFalse(body['store'])
            self.assertNotIn('response_format', body)
            return httpx.Response(200, json={'output': [{'type': 'message', 'content': '{"ok":true}'}]})
        result, _ = self.run_request('lmstudio', response, reasoning='off')
        self.assertEqual(result.mode, 'application-validated')

    def test_openai_budget_and_default_temperature(self):
        _, seen = self.run_request('openai', temperature='default')
        body = seen[-1][1]
        self.assertIn('max_completion_tokens', body)
        self.assertNotIn('max_tokens', body)
        self.assertNotIn('temperature', body)

    def test_checkpoints_do_not_replay_completed_requests(self):
        from app.guide_builder.ai import Client
        cfg = ep.resolve('guide', {'ai_model': 'synthetic'})
        values = {}
        def checkpoint(key, value):
            if value is None:
                return values.get(key)
            values[key] = value
        with patch('app.ai.endpoints.Endpoint') as endpoint:
            endpoint.return_value.ask.return_value = ep.Result('{"ok":true}', {}, 'schema', .1)
            client = Client(cfg, checkpoint=checkpoint)
            first = client.json('Prompt', [], SCHEMA, 'test')
            second = client.json('Prompt', [], SCHEMA, 'test')
            self.assertEqual(first.data, second.data)
            self.assertEqual(endpoint.return_value.ask.call_count, 1)

    def test_concurrency_limit_is_shared_and_reconfigurable(self):
        import threading
        from concurrent.futures import ThreadPoolExecutor
        cfg = ep.resolve('guide', {'ai_base_url': 'http://concurrency.test/v1'})
        entered, release, second = threading.Event(), threading.Event(), threading.Event()
        def first():
            with ep.server_slot(cfg):
                entered.set()
                release.wait(2)
        def follower():
            with ep.server_slot({**cfg, 'concurrency': 4}):
                second.set()
        with ThreadPoolExecutor(2) as pool:
            a = pool.submit(first)
            self.assertTrue(entered.wait(1))
            b = pool.submit(follower)
            self.assertFalse(second.wait(.15))
            release.set()
            a.result(); b.result()
        self.assertTrue(second.is_set())

    def test_only_format_errors_trigger_fallback(self):
        def response(request, body, count):
            if count < 3:
                return httpx.Response(400, text="unsupported response_format")
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"ok":true}'}}]})
        result, seen = self.run_request(callback=response)
        self.assertEqual(len(seen), 3)
        self.assertNotIn("response_format", seen[-1][1])
        self.assertEqual(result.mode, "application-validated")

    def test_auth_errors_are_not_retried(self):
        calls = []
        def response(request, body, count):
            calls.append(count)
            return httpx.Response(401, text="secret must never appear")
        with self.assertRaisesRegex(ep.InferenceError, "authentication failed"):
            self.run_request(callback=response)
        self.assertEqual(calls, [1])

    def test_context_error_does_not_change_format(self):
        calls = []
        def response(request, body, count):
            calls.append(count)
            return httpx.Response(400, text="context too long")
        with self.assertRaisesRegex(ep.InferenceError, "context"):
            self.run_request(callback=response)
        self.assertEqual(calls, [1])

    def test_wrong_json_retries_once_then_fails(self):
        calls = []
        def response(request, body, count):
            calls.append(count)
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"ok":false}'}}]})
        with self.assertRaisesRegex(ep.InferenceError, "structure"):
            self.run_request(callback=response)
        self.assertEqual(calls, [1, 2])

    def test_local_overrides_and_vision_inheritance(self):
        config = {"ai_model": "default", "ai_task_overrides": json.dumps({"scan": {"model": "vision"}, "guide": {"model": "reasoning"}})}
        self.assertEqual(ep.resolve("guide_vision", config)["model"], "vision")
        self.assertEqual(ep.resolve("guide", config)["model"], "reasoning")
        self.assertEqual(ep.resolve("cleanup", config)["model"], "default")

    def test_context_budget_rejects_without_inference(self):
        cfg = ep.resolve("guide", {"ai_model": "x"})
        cfg["context_tokens"] = 2048
        with patch.object(ep, "capabilities", return_value={}):
            with self.assertRaisesRegex(ep.InferenceError, "context budget"):
                ep.Endpoint(cfg).budget("schema", [{"type": "text", "text": "x" * 10000}])

    def test_json_schema_rejects_extra_fields(self):
        with self.assertRaises(ep.InferenceError):
            ep.parse_json('{"ok":true,"extra":42}', SCHEMA)

    def test_subscription_keeps_transport_separate(self):
        cfg = ep.resolve("guide", {"ai_provider": "chatgpt_subscription", "ai_chatgpt_model": "test", "ai_endpoint_type": "lmstudio"})
        calls = []
        def subscription(system, content):
            calls.append(system)
            return {"text": '{"ok":true}', "usage": {"total_tokens": 7}}
        result = ep.Endpoint(cfg, subscription=subscription).ask("Return JSON", [], SCHEMA)
        self.assertEqual(result.mode, "application-validated")
        self.assertEqual(len(calls), 1)
