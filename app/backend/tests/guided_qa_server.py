"""Synthetic model server for disposable container/browser tests; not an LLM."""
import copy
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from test_guide_builder_pipeline import LINES, OUTLINE, SECTIONS


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, value, status=200):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == '/api/v1/models':
            return self.send({'models': [{'type': 'llm', 'key': 'synthetic', 'capabilities': {'vision': True, 'reasoning': {'allowed_options': ['off', 'on']}}, 'loaded_instances': [{'id': 'synthetic', 'config': {'context_length': 65536}}]}]})
        if self.path in {'/api/tags', '/api/ps'}:
            return self.send({'models': [{'name': 'synthetic', 'context_length': 65536}]})
        return self.send({'data': [{'id': 'synthetic'}]})

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/api/show':
            return self.send({'capabilities': ['vision'], 'thinking': {'values': [True, False]}})
        if data.get('model') == 'slow':
            time.sleep(4)
        if data.get('model') == 'broken':
            return self.send({'error': 'synthetic unavailable'}, 503)
        if self.path == '/api/v1/chat':
            text = data.get('system_prompt', '') + '\n' + json.dumps(data.get('input', []))
        else:
            text = json.dumps(data.get('messages', []))
        if 'Pattern text, page by page:' in text:
            answer = json.dumps(copy.deepcopy(OUTLINE))
        elif 'Section:' in text:
            answer = json.dumps(copy.deepcopy(SECTIONS['Crown' if 'Section: Crown' in text else 'Brim']))
        elif 'synthetic test' in text or 'ok equal to true' in text:
            answer = '{"ok":true}'
        elif 'What colour' in text:
            answer = 'Red'
        elif 'Reply with OK' in text:
            answer = 'OK'
        else:
            answer = '\n'.join(LINES)
        if self.path == '/api/chat':
            return self.send({'message': {'content': answer}, 'done_reason': 'stop', 'prompt_eval_count': 100, 'eval_count': 50})
        if self.path == '/api/v1/chat':
            return self.send({'output': [{'type': 'message', 'content': answer}], 'stats': {'input_tokens': 100, 'total_output_tokens': 50}})
        return self.send({'choices': [{'message': {'content': answer}, 'finish_reason': 'stop'}], 'usage': {'prompt_tokens': 100, 'completion_tokens': 50}})


if __name__ == '__main__':
    ThreadingHTTPServer(('127.0.0.1', 18081), Handler).serve_forever()
